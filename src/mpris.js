import dbus from 'dbus-next'
import EventEmitter from 'events'
import { isDeepStrictEqual } from 'node:util'

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.'
const PLAYER_PATH = '/org/mpris/MediaPlayer2'
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player'
const ROOT_IFACE = 'org.mpris.MediaPlayer2'
const PROPS_IFACE = 'org.freedesktop.DBus.Properties'
const BUS_NAME = 'org.freedesktop.DBus'
const BUS_PATH = '/org/freedesktop/DBus'

// What the module uses of every player, as MPRIS fixes it. Not asked from the player: Chrome answers
// with an empty description, and dbus-next then finds nothing to call
const PLAYER_XML = `<node>
	<interface name="${PROPS_IFACE}">
		<method name="Get">
			<arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="out"/>
		</method>
		<method name="Set">
			<arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="in"/>
		</method>
	</interface>
	<interface name="${PLAYER_IFACE}">
		<method name="PlayPause"/>
		<method name="Play"/>
		<method name="Pause"/>
		<method name="Stop"/>
		<method name="Next"/>
		<method name="Previous"/>
		<method name="Seek"><arg type="x" direction="in"/></method>
	</interface>
</node>`

// What the bus shall pass on: a player changed something, jumped within the track, a player started or closed
const SIGNAL_RULES = [
	`type='signal',path='${PLAYER_PATH}',interface='${PROPS_IFACE}',member='PropertiesChanged'`,
	`type='signal',path='${PLAYER_PATH}',interface='${PLAYER_IFACE}',member='Seeked'`,
	`type='signal',sender='${BUS_NAME}',member='NameOwnerChanged',arg0namespace='org.mpris.MediaPlayer2'`,
]

const NEVER_PLAYED = { started: 0, played: 0, status: null }

// Browsers and second windows add a number that changes with every start:
// org.mpris.MediaPlayer2.firefox.instance_1_94, org.mpris.MediaPlayer2.vlc.instance7389
const INSTANCE_SUFFIX = /\.instance[\d_]+$/
const ID_SEPARATOR = '|' // not allowed in bus names

// Signals carry the changes; this only catches players that do not announce theirs, and a dead bus
const RESYNC_MS = 10000

// Some players take their name before they can answer, and announce nothing when they can
const UNREAD_RETRY_MS = 500
const UNREAD_RETRIES = 10

const ANSWER_TIMEOUT_MS = 2000
const COMMAND_REFRESH_MS = 150

// So long a value that was just set counts, whatever is read: players take it over with a delay
const HOLD_MS = 1000
const RECONNECT_MS = 5000

/** Whether the bus answered last time; unknown (null) until the first attempt ends */
const Link = { UP: 'up', DOWN: 'down' }

/** What a player can be told, see sendCommand */
const Command = {
	PLAY_PAUSE: 'playPause',
	PLAY: 'play',
	PAUSE: 'pause',
	STOP: 'stop',
	NEXT: 'next',
	PREVIOUS: 'previous',
	SEEK: 'seek', // seconds, negative is back
	SET_VOLUME: 'setVolume', // percent
	CHANGE_VOLUME: 'changeVolume', // percent points, negative is quieter
	SHUFFLE: 'shuffle', // a Shuffle value
	LOOP: 'loop', // a Loop value
}

const Shuffle = { TOGGLE: 'toggle', ON: 'on', OFF: 'off' }

/** The loop states of MPRIS, and NEXT_MODE for one button that steps through them */
const Loop = { NONE: 'None', PLAYLIST: 'Playlist', TRACK: 'Track', NEXT_MODE: 'next' }
const LOOP_ORDER = [Loop.NONE, Loop.PLAYLIST, Loop.TRACK]

const FULL_VOLUME = 100
const MICROSECONDS = 1000000

// Longer than any track. Chrome gives a live stream the largest number there is as its length
const MAX_LENGTH_S = 30 * 24 * 3600

// Fields of a player that can be set. null in the player: it does not offer this
const FIELDS = {
	volume: { property: 'Volume', signature: 'd', encode: (percent) => percent / FULL_VOLUME },
	shuffle: { property: 'Shuffle', signature: 'b', encode: (on) => on },
	loop: { property: 'LoopStatus', signature: 's', encode: (state) => state },
}

/** Options may come from an expression, so anything can arrive here */
function toNumber(value) {
	// Number('') is 0: an empty variable would mute the player
	const isEmpty = String(value ?? '').trim() === ''
	const number = isEmpty ? NaN : Number(value)
	if (!Number.isFinite(number)) {
		throw new Error(`"${value}" is not a number`)
	}
	return number
}

/** Some players go above 100 %; turning up never makes those quieter */
function limitVolume(percent, current) {
	return Math.max(0, Math.min(percent, Math.max(FULL_VOLUME, current)))
}

function nextLoop(current) {
	return LOOP_ORDER[(LOOP_ORDER.indexOf(current) + 1) % LOOP_ORDER.length]
}

// Command -> the MPRIS method to call, or the field to set
const COMMANDS = {
	[Command.PLAY_PAUSE]: () => ({ method: 'PlayPause' }),
	[Command.PLAY]: () => ({ method: 'Play' }),
	[Command.PAUSE]: () => ({ method: 'Pause' }),
	[Command.STOP]: () => ({ method: 'Stop' }),
	[Command.NEXT]: () => ({ method: 'Next' }),
	[Command.PREVIOUS]: () => ({ method: 'Previous' }),
	[Command.SEEK]: (_player, seconds) => ({
		method: 'Seek',
		args: [BigInt(Math.round(toNumber(seconds) * MICROSECONDS))],
	}),
	[Command.SET_VOLUME]: (_player, percent) => ({ field: 'volume', to: limitVolume(toNumber(percent), FULL_VOLUME) }),
	[Command.CHANGE_VOLUME]: (player, points) => ({
		field: 'volume',
		to: limitVolume(player.volume + toNumber(points), player.volume),
	}),
	[Command.SHUFFLE]: (player, mode) => ({
		field: 'shuffle',
		to: mode === Shuffle.TOGGLE ? !player.shuffle : mode === Shuffle.ON,
	}),
	[Command.LOOP]: (player, mode) => ({ field: 'loop', to: mode === Loop.NEXT_MODE ? nextLoop(player.loop) : mode }),
}

/** Fails when the other side does not answer in time; D-Bus itself waits forever */
function withTimeout(promise) {
	let timer
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`no answer within ${ANSWER_TIMEOUT_MS} ms`)), ANSWER_TIMEOUT_MS)
	})
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Talks to whatever MPRIS-compatible media players are on the session bus
 * and keeps a lightweight cache of which ones exist and their playback state.
 */
class MprisManager extends EventEmitter {
	constructor(log) {
		super()
		this.log = log || (() => {})
		this.bus = null
		this.players = new Map() // busName -> { busName, identity, status, metadata, length, artUrl, volume, shuffle, loop }
		this.clocks = new Map() // busName -> { seconds, readAt, rate }, see getTime; none: no position
		this.tick = 0
		this.activity = new Map() // busName -> { started, played, status }, see updateActivePlayer
		this.link = null
		this.resyncTimer = null
		this.refresh = null // the running refresh
		this.refreshAgain = false // something changed while it ran
		this.retryTimer = null
		this.retriesLeft = UNREAD_RETRIES
		this.reconnectTimer = null
		this.holds = new Map() // 'busName field' -> until when the set value counts, see setField
		this.holdTimer = null
	}

	/**
	 * Connects and keeps connecting: emits "connected" when the bus answers, "disconnected" (with the
	 * error) when it is lost or missing, and tries again until destroy().
	 */
	connect() {
		let bus
		try {
			bus = this.openBus()
		} catch (err) {
			this.loseBus(err)
			return
		}

		// dbus-next reports a missing or closed socket here; without a listener it ends the process
		bus.on('error', (err) => {
			if (bus === this.bus) {
				this.loseBus(err)
			}
		})

		this.bus = bus
		this.resyncTimer = setInterval(() => this.refreshPlayers(), RESYNC_MS)
		this.watchSignals(bus)
		this.refreshPlayers()
	}

	/** Refreshes on every signal of a player, so buttons follow at once */
	watchSignals(bus) {
		bus.on('message', (msg) => {
			if (bus !== this.bus || !this.isPlayerSignal(msg)) {
				return
			}

			this.retriesLeft = UNREAD_RETRIES
			this.refreshPlayers()
		})

		for (const rule of SIGNAL_RULES) {
			const addMatch = new dbus.Message({
				destination: BUS_NAME,
				path: BUS_PATH,
				interface: BUS_NAME,
				member: 'AddMatch',
				signature: 's',
				body: [rule],
			})
			bus.call(addMatch).catch((err) => this.log('warn', `No signals from the players: ${err.message}`))
		}
	}

	isPlayerSignal(msg) {
		if (msg.type !== dbus.MessageType.SIGNAL) {
			return false
		}

		if (msg.member === 'NameOwnerChanged') {
			return msg.body[0].startsWith(MPRIS_PREFIX)
		}

		return msg.path === PLAYER_PATH
	}

	openBus() {
		return dbus.sessionBus({ busAddress: this.resolveSessionBusAddress() })
	}

	/** Forgets the bus and its players, tells the module once, and plans the next attempt */
	loseBus(err) {
		this.closeBus()
		this.reconnectTimer = setTimeout(() => this.connect(), RECONNECT_MS)

		if (this.link === Link.DOWN) {
			this.log('debug', `D-Bus still not reachable: ${err.message}`)
			return
		}

		this.link = Link.DOWN
		this.players.clear()
		this.clocks.clear()
		this.updateActivePlayer()
		this.emit('players-changed')
		this.emit('disconnected', err)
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
		clearTimeout(this.reconnectTimer)
		this.closeBus()
	}

	closeBus() {
		clearInterval(this.resyncTimer)
		clearTimeout(this.retryTimer)
		clearTimeout(this.holdTimer)
		this.holds.clear()
		this.refresh = null
		this.refreshAgain = false
		const bus = this.bus
		this.bus = null

		try {
			bus?.disconnect()
		} catch (e) {
			// ignore
		}
	}

	/**
	 * Reads all players; called while it runs, it reads once more afterwards, however often it was called.
	 * Never rejects: timers call it, and an unhandled error ends the module
	 */
	refreshPlayers() {
		if (this.refresh) {
			this.refreshAgain = true
			return this.refresh
		}

		const logError = (err) => this.log('error', `Reading the players failed: ${err.stack}`)
		const refresh = this.readBus().catch(logError).then(() => {
			// A lost bus has already cleared this refresh
			if (refresh !== this.refresh) return

			this.refresh = null
			if (this.refreshAgain) {
				this.refreshAgain = false
				return this.refreshPlayers()
			}
		})
		this.refresh = refresh
		return refresh
	}

	async readBus() {
		const bus = this.bus
		if (!bus) return

		let busNames
		try {
			busNames = await withTimeout(this.listBusNames(bus))
		} catch (err) {
			if (bus === this.bus) {
				this.loseBus(err)
			}
			return
		}

		if (bus !== this.bus) return
		if (this.link !== Link.UP) {
			this.link = Link.UP
			this.emit('connected')
		}

		// Read first, apply after: the bus may be lost or replaced while a player answers
		const askedAt = Date.now()
		const infos = await this.readPlayers(busNames)
		if (bus !== this.bus) return

		this.applyPlayers(busNames, infos, askedAt)
		this.retryUnread(busNames)
	}

	/** Reads again soon when a player is there but has never answered; gives up after a few times */
	retryUnread(busNames) {
		clearTimeout(this.retryTimer)
		if (this.retriesLeft === 0 || busNames.every((busName) => this.players.has(busName))) {
			return
		}

		this.retriesLeft--
		this.retryTimer = setTimeout(() => this.refreshPlayers(), UNREAD_RETRY_MS)
	}

	async listBusNames(bus) {
		const dbusObj = await bus.getProxyObject(BUS_NAME, BUS_PATH)
		const names = await dbusObj.getInterface(BUS_NAME).ListNames()
		return names.filter((n) => n.startsWith(MPRIS_PREFIX))
	}

	/** What each player reports; one that does not answer is left out */
	async readPlayers(busNames) {
		const reads = busNames.map(async (busName) => {
			try {
				return await withTimeout(this.readPlayerInfo(busName))
			} catch (err) {
				this.log('debug', `Failed to read MPRIS player ${busName}: ${err.message}`)
				return null
			}
		})

		const infos = await Promise.all(reads)
		return infos.filter((info) => info !== null)
	}

	/** Takes over what the players reported when asked at askedAt, drops the closed ones, tells the module if anything changed */
	applyPlayers(busNames, infos, askedAt) {
		let changed = false

		for (const { clock, ...info } of infos) {
			// Kept apart: the position moves all the time and is no change to tell about
			this.clocks.set(info.busName, clock)
			this.keepHeld(info, askedAt)
			if (!isDeepStrictEqual(this.players.get(info.busName), info)) {
				changed = true
			}
			this.players.set(info.busName, info)
		}

		for (const busName of Array.from(this.players.keys())) {
			if (!busNames.includes(busName)) {
				this.players.delete(busName)
				this.clocks.delete(busName)
				changed = true
			}
		}

		if (changed) {
			this.updateActivePlayer()
			this.emit('players-changed')
		}
	}

	/** One interface of a player, to call its methods */
	async getPlayerInterface(busName, iface) {
		const obj = await this.bus.getProxyObject(busName, PLAYER_PATH, PLAYER_XML)
		return obj.getInterface(iface)
	}

	async readPlayerInfo(busName) {
		const props = await this.getPlayerInterface(busName, PROPS_IFACE)

		// Every player has both. One alone may be missing; without either it is not ready yet
		const reportedIdentity = await this.readOptional(props, 'Identity', ROOT_IFACE)
		const reportedStatus = await this.readOptional(props, 'PlaybackStatus')
		if (reportedIdentity === null && reportedStatus === null) {
			throw new Error('no answer about the player yet')
		}

		const identity = reportedIdentity || busName.slice(MPRIS_PREFIX.length)
		const status = reportedStatus || 'Stopped'

		let metadata = {}
		try {
			const metaVariant = await props.Get(PLAYER_IFACE, 'Metadata')
			metadata = this.unwrapMetadata(metaVariant?.value)
		} catch (e) {
			// ignore
		}

		const volume = await this.readOptional(props, 'Volume')
		const shuffle = await this.readOptional(props, 'Shuffle')
		const loop = await this.readOptional(props, 'LoopStatus')

		return {
			busName,
			identity,
			status,
			metadata,
			length: this.lengthOf(metadata),
			artUrl: metadata['mpris:artUrl'] || null,
			clock: await this.readClock(props),
			volume: volume === null ? null : Math.round(volume * FULL_VOLUME),
			shuffle,
			loop,
		}
	}

	/** A property not every player has; null if it is missing */
	async readOptional(props, name, iface = PLAYER_IFACE) {
		try {
			const variant = await props.Get(iface, name)
			return variant?.value ?? null
		} catch (e) {
			return null
		}
	}

	/** Where the track is now and how fast it runs; null if the player does not tell */
	async readClock(props) {
		const position = await this.readOptional(props, 'Position')
		const readAt = Date.now()
		if (position === null) {
			return null
		}

		const rate = (await this.readOptional(props, 'Rate')) ?? 1
		return { seconds: Number(position) / MICROSECONDS, readAt, rate }
	}

	/** Length of the track in seconds; null for a live stream or if it is missing */
	lengthOf(metadata) {
		const seconds = Number(metadata['mpris:length']) / MICROSECONDS
		return seconds > 0 && seconds <= MAX_LENGTH_S ? seconds : null
	}

	/**
	 * Position and length of a player's track in seconds, null where unknown. Players do not announce
	 * the position while they play, so it is counted on from the last reading:
	 *   read 60 s at 12:00:00, rate 1 -> at 12:00:05 it is 65 s
	 */
	getTime(busName) {
		const { length = null, status } = this.getPlayer(busName) ?? {}
		const clock = this.clocks.get(busName)
		if (!clock) {
			return { position: null, length }
		}

		const passed = status === 'Playing' ? ((Date.now() - clock.readAt) / 1000) * clock.rate : 0
		return { position: Math.max(0, Math.min(clock.seconds + passed, length ?? Infinity)), length }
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

	/** Tells a player what to do: a Command and, where it takes one, its value */
	async sendCommand(requested, command, value) {
		const busName = this.resolveBusName(requested)
		if (!busName) {
			throw new Error(this.missingPlayerText(requested))
		}

		const { method, args = [], field, to } = COMMANDS[command](this.getPlayer(busName), value)
		if (method) {
			await this.callMethod(busName, method, args)
			return
		}

		await this.setField(busName, field, to)
	}

	async callMethod(busName, method, args) {
		const player = await this.getPlayerInterface(busName, PLAYER_IFACE)
		await player[method](...args)
		this.refreshSoon()
	}

	/**
	 * Sets volume, shuffle or loop. The value counts at once and for HOLD_MS, so that dial ticks add up
	 * while the player still reports the ones before; then what the player reports counts again.
	 */
	async setField(busName, field, to) {
		const player = this.getPlayer(busName)
		if (player[field] === null) {
			throw new Error(`${player.identity} has no ${field} control`)
		}

		player[field] = to
		this.holds.set(`${busName} ${field}`, Date.now() + HOLD_MS)
		this.emit('players-changed')

		try {
			await this.writeField(busName, field, to)
		} catch (err) {
			this.holds.delete(`${busName} ${field}`)
			this.refreshSoon()
			throw err
		}

		clearTimeout(this.holdTimer)
		this.holdTimer = setTimeout(() => this.refreshPlayers(), HOLD_MS)
	}

	/**
	 * Puts the values that were just set over the ones read. What counts is when the player was asked:
	 * the answers may come late, when another player hangs.
	 */
	keepHeld(info, askedAt) {
		const player = this.getPlayer(info.busName)
		for (const field of Object.keys(FIELDS)) {
			const until = this.holds.get(`${info.busName} ${field}`)
			if (player && until > askedAt) {
				info[field] = player[field]
			}
		}
	}

	async writeField(busName, field, to) {
		const { property, signature, encode } = FIELDS[field]
		const props = await this.getPlayerInterface(busName, PROPS_IFACE)
		await props.Set(PLAYER_IFACE, property, new dbus.Variant(signature, encode(to)))
	}

	/** For players that do not announce what a command changed */
	refreshSoon() {
		setTimeout(() => this.refreshPlayers(), COMMAND_REFRESH_MS)
	}
}

export { MprisManager, MPRIS_PREFIX, Command, Loop, Shuffle }
