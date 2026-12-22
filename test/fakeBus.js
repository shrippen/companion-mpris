import EventEmitter from 'node:events'
import dbus from 'dbus-next'

const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player'

/**
 * Stands in for a dbus-next bus: answers what the player block asks.
 * players: { 'org.mpris.MediaPlayer2.vlc': { PlaybackStatus: 'Playing' } }
 */
class FakeBus extends EventEmitter {
	constructor(players = {}) {
		super()
		this.players = players
		this.rules = [] // the signals asked for
		this.silent = new Set() // players that never answer
		this.undescribed = new Set() // players that do not say which interfaces they have, as Chrome
		this.reads = 0 // how often the list of names was read
		this.calls = [] // what the player was told
		this.delay = 0 // ms until the player takes over a new value
		this.refuses = false // the player rejects every new value
		this.lost = null // the error every call fails with
	}

	/** xml: the caller's own description of the object; without it the player is asked for one */
	async getProxyObject(busName, _path, xml) {
		if (this.lost) {
			throw this.lost
		}

		const props = {
			Get: async (_iface, name) => {
				if (this.silent.has(busName)) {
					await new Promise(() => {})
				}

				const value = this.players[busName]?.[name]
				if (value === undefined) {
					throw new Error(`no property ${name}`)
				}
				return { value }
			},
		}
		// Every other method of a player is noted: ['Seek', 10000000n]
		const record =
			(method) =>
			async (...args) =>
				this.calls.push([method, ...args])
		const names = ['PlayPause', 'Play', 'Pause', 'Stop', 'Next', 'Previous', 'Seek']
		const methods = Object.fromEntries(names.map((name) => [name, record(name)]))
		const Set = async (_iface, name, variant) => {
			this.calls.push(['Set', name, variant.signature, variant.value])
			if (this.refuses) {
				throw new Error('refused')
			}
			if (this.delay === Infinity) {
				return
			}
			if (this.delay > 0) {
				setTimeout(() => this.change(busName, name, variant.value), this.delay)
				return
			}
			this.change(busName, name, variant.value)
		}
		const ListNames = async () => {
			this.reads++
			return Object.keys(this.players)
		}
		const all = Object.entries({ ...props, ...methods, Set, ListNames })
		const isDescribed = (name) => (xml ? xml.includes(`"${name}"`) : !this.undescribed.has(busName))
		const getInterface = (iface) => {
			if (!isDescribed(iface)) {
				throw new Error(`interface not found in proxy object: ${iface}`)
			}
			return Object.fromEntries(all.filter(([method]) => isDescribed(method)))
		}
		return { getInterface }
	}

	/** The player block subscribes to signals with this */
	async call(message) {
		this.rules.push(message.body[0])
	}

	/** The player changes a property and announces it */
	change(busName, property, value) {
		this.players[busName][property] = value
		this.announce('org.freedesktop.DBus.Properties', 'PropertiesChanged', [PLAYER_IFACE, {}, []])
	}

	start(busName, properties) {
		this.players[busName] = properties
		this.announce('org.freedesktop.DBus', 'NameOwnerChanged', [busName, '', ':1.7'], '/org/freedesktop/DBus')
	}

	close(busName) {
		delete this.players[busName]
		this.announce('org.freedesktop.DBus', 'NameOwnerChanged', [busName, ':1.7', ''], '/org/freedesktop/DBus')
	}

	announce(iface, member, body, path = '/org/mpris/MediaPlayer2') {
		this.emit('message', { type: dbus.MessageType.SIGNAL, path, interface: iface, member, body })
	}

	disconnect() {}
}

/** Lets pending promises run on */
async function settle() {
	for (let i = 0; i < 50; i++) {
		await Promise.resolve()
	}
}

export { FakeBus, settle }
