import dbus from 'dbus-next'
import EventEmitter from 'events'

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.'
const PLAYER_PATH = '/org/mpris/MediaPlayer2'
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player'
const ROOT_IFACE = 'org.mpris.MediaPlayer2'
const PROPS_IFACE = 'org.freedesktop.DBus.Properties'

const NEVER_PLAYED = { started: 0, played: 0, status: null }

// Browsers and second windows add a number that changes with every start:
// org.mpris.MediaPlayer2.firefox.instance_1_94, org.mpris.MediaPlayer2.vlc.instance7389
const INSTANCE_SUFFIX = /\.instance[\d_]+$/
const ID_SEPARATOR = '|' // not allowed in bus names

/**
 * Talks to whatever MPRIS-compatible media players are on the session bus
 * and keeps a lightweight cache of which ones exist and their playback state.
 */
class MprisManager extends EventEmitter {
	constructor(log) {
		super()
		this.log = log || (() => {})
		this.bus = null
		this.players = new Map() // busName -> { busName, identity, status, metadata }
		this.tick = 0
		this.activity = new Map() // busName -> { started, played, status }, see updateActivePlayer
		this.pollTimer = null
	}

	async connect() {
		this.bus = dbus.sessionBus({ busAddress: this.resolveSessionBusAddress() })
		await this.refreshPlayers()
		this.pollTimer = setInterval(() => {
			this.refreshPlayers().catch((err) => this.log('debug', `MPRIS poll error: ${err.message}`))
		}, 2000)
	}

	/**
	 * Companion runs each module in a subprocess that does not inherit the
	 * desktop session's environment, so DBUS_SESSION_BUS_ADDRESS (and DISPLAY,
	 * which dbus-next would otherwise fall back to) are usually missing. The
	 * session bus socket is at a well-known location under XDG_RUNTIME_DIR, so
	 * reconstruct the address from there instead.
	 */
	resolveSessionBusAddress() {
		if (process.env.DBUS_SESSION_BUS_ADDRESS) {
			return process.env.DBUS_SESSION_BUS_ADDRESS
		}
		const runtimeDir = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`
		return `unix:path=${runtimeDir}/bus`
	}

	destroy() {
		if (this.pollTimer) {
			clearInterval(this.pollTimer)
			this.pollTimer = null
		}
		if (this.bus) {
			try {
				this.bus.disconnect()
			} catch (e) {
				// ignore
			}
			this.bus = null
		}
	}

	async refreshPlayers() {
		if (!this.bus) return

		const dbusObj = await this.bus.getProxyObject('org.freedesktop.DBus', '/org/freedesktop/DBus')
		const dbusIface = dbusObj.getInterface('org.freedesktop.DBus')
		const names = await dbusIface.ListNames()
		const busNames = names.filter((n) => n.startsWith(MPRIS_PREFIX))

		const seen = new Set()
		let changed = false

		for (const busName of busNames) {
			seen.add(busName)
			try {
				const info = await this.readPlayerInfo(busName)
				const existing = this.players.get(busName)
				if (!existing || existing.status !== info.status || existing.identity !== info.identity ||
					JSON.stringify(existing.metadata) !== JSON.stringify(info.metadata)) {
					changed = true
				}
				this.players.set(busName, info)
			} catch (err) {
				this.log('debug', `Failed to read MPRIS player ${busName}: ${err.message}`)
			}
		}

		for (const busName of Array.from(this.players.keys())) {
			if (!seen.has(busName)) {
				this.players.delete(busName)
				changed = true
			}
		}

		if (changed) {
			this.updateActivePlayer()
			this.emit('players-changed')
		}
	}

	async readPlayerInfo(busName) {
		const obj = await this.bus.getProxyObject(busName, PLAYER_PATH)
		const props = obj.getInterface(PROPS_IFACE)

		let identity = busName.slice(MPRIS_PREFIX.length)
		try {
			const identityVariant = await props.Get(ROOT_IFACE, 'Identity')
			if (identityVariant?.value) identity = identityVariant.value
		} catch (e) {
			// some players omit Identity, fall back to bus name suffix
		}

		let status = 'Stopped'
		try {
			const statusVariant = await props.Get(PLAYER_IFACE, 'PlaybackStatus')
			if (statusVariant?.value) status = statusVariant.value
		} catch (e) {
			// ignore
		}

		let metadata = {}
		try {
			const metaVariant = await props.Get(PLAYER_IFACE, 'Metadata')
			metadata = this.unwrapMetadata(metaVariant?.value)
		} catch (e) {
			// ignore
		}

		return { busName, identity, status, metadata }
	}

	unwrapMetadata(raw) {
		if (!raw) return {}
		const result = {}
		for (const [key, variant] of Object.entries(raw)) {
			let value = variant?.value !== undefined ? variant.value : variant
			if (typeof value === 'bigint') value = Number(value)
			result[key] = value
		}
		return result
	}

	/** List of currently known players, e.g. for building dropdown choices */
	listPlayers() {
		return Array.from(this.players.values())
	}

	/**
	 * What a button saves for a player, the same after its restart: the bus name, for one with an
	 * instance number the name without it plus the identity. Chrome and Tidal are both "chromium":
	 *   org.mpris.MediaPlayer2.chromium.instance4711 -> org.mpris.MediaPlayer2.chromium|Tidal
	 */
	playerId({ busName, identity }) {
		const app = busName.replace(INSTANCE_SUFFIX, '')
		return app === busName ? busName : `${app}${ID_SEPARATOR}${identity}`
	}

	/** The active running instance of a player saved by playerId, or by 1.0.0 with an old number */
	findInstance(requested) {
		const [savedName, ...rest] = requested.split(ID_SEPARATOR)
		const identity = rest.join(ID_SEPARATOR)
		const app = savedName.replace(INSTANCE_SUFFIX, '')
		const instances = this.listPlayers().filter((p) => p.busName.replace(INSTANCE_SUFFIX, '') === app)

		if (identity) {
			return this.pickActive(instances.filter((p) => p.identity === identity))?.busName ?? null
		}

		// 1.0.0 saved no identity: take the program only if it is the one with this name
		const programs = new Set(instances.map((p) => p.identity))
		return programs.size === 1 ? this.pickActive(instances).busName : null
	}

	/** Resolves a requested player (id from playerId, bus name, '' or 'auto') to a bus name, null if it is not running */
	resolveBusName(requested) {
		// A chosen player is never replaced by another: a Spotify button must not pause the browser
		if (requested && requested !== 'auto') {
			return this.players.has(requested) ? requested : this.findInstance(requested)
		}

		return this.pickActive(this.listPlayers())?.busName ?? null
	}

	/**
	 * Notes after every change of the players who started and who played last; pickActive reads it.
	 * One update is one tick:  A plays, B starts -> A {started 1, played 2}, B {started 2, played 2}
	 */
	updateActivePlayer() {
		this.tick++
		const before = this.activity
		this.activity = new Map()

		for (const { busName, status } of this.listPlayers()) {
			const last = before.get(busName) ?? NEVER_PLAYED
			const playing = status === 'Playing'
			this.activity.set(busName, {
				started: playing && last.status !== 'Playing' ? this.tick : last.started,
				played: playing ? this.tick : last.played,
				status,
			})
		}
	}

	/**
	 * The active one of these players: the one that started last of those that play. When none
	 * plays, the one that played last, so Play resumes what was paused; else the first.
	 */
	pickActive(players) {
		// A player that is just being read has no entry yet
		const rank = (p) => this.activity.get(p.busName) ?? NEVER_PLAYED
		const isPlaying = (p) => Number(p.status === 'Playing')

		const sorted = players.toSorted(
			(a, b) => isPlaying(b) - isPlaying(a) || rank(b).played - rank(a).played || rank(b).started - rank(a).started,
		)
		return sorted[0] ?? null
	}

	getPlayer(busName) {
		return this.players.get(busName) || null
	}

	/** Why resolveBusName found nothing, for the log */
	missingPlayerText(requested) {
		if (!requested || requested === 'auto') {
			return 'No MPRIS player found'
		}

		return `${requested} was not found`
	}

	async callPlayerMethod(requestedBusName, method) {
		const busName = this.resolveBusName(requestedBusName)
		if (!busName) {
			throw new Error(this.missingPlayerText(requestedBusName))
		}
		const obj = await this.bus.getProxyObject(busName, PLAYER_PATH)
		const iface = obj.getInterface(PLAYER_IFACE)
		if (typeof iface[method] !== 'function') {
			throw new Error(`Unsupported MPRIS method: ${method}`)
		}
		await iface[method]()
		// Give the player a moment then refresh so feedbacks/variables update quickly
		setTimeout(() => {
			this.refreshPlayers().catch(() => {})
		}, 150)
	}

	playPause(busName) {
		return this.callPlayerMethod(busName, 'PlayPause')
	}
	play(busName) {
		return this.callPlayerMethod(busName, 'Play')
	}
	pause(busName) {
		return this.callPlayerMethod(busName, 'Pause')
	}
	stop(busName) {
		return this.callPlayerMethod(busName, 'Stop')
	}
	next(busName) {
		return this.callPlayerMethod(busName, 'Next')
	}
	previous(busName) {
		return this.callPlayerMethod(busName, 'Previous')
	}
}

export { MprisManager, MPRIS_PREFIX }
