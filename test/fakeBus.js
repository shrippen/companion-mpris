import EventEmitter from 'node:events'

/**
 * Stands in for a dbus-next bus: answers what the player block asks.
 * players: { 'org.mpris.MediaPlayer2.vlc': { PlaybackStatus: 'Playing' } }
 */
class FakeBus extends EventEmitter {
	constructor(players = {}) {
		super()
		this.players = players
		this.silent = new Set() // players that never answer
		this.lost = null // the error every call fails with
	}

	async getProxyObject(busName) {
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
		return { getInterface: () => ({ ...props, ListNames: async () => Object.keys(this.players) }) }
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
