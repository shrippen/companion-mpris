import { Loop, MprisManager, MPRIS_PREFIX } from '../src/mpris.js'
import world from './world.cjs'

const DEMO_VOLUME = 60 // percent

/**
 * Internal demo (screenshots only, never in the packaged module): no D-Bus, made-up players
 * that play the score of Studio Weber, the demo world shared by all shrippen projects
 * (demo/world.cjs, generated from shrippen.github.io/demo; do not edit it here). All commands work on
 * this in-memory state, so buttons, feedbacks and variables behave like with real players.
 */
class FakeMprisManager extends MprisManager {
	constructor(log) {
		super(log)
		const media = world.data.media
		this.tracks = media.tracks
		this.album = media.album
		for (const p of media.players) {
			const busName = MPRIS_PREFIX + p.identity.split(' ')[0].toLowerCase()
			const index = Math.max(0, this.tracks.findIndex((t) => t.title === p.track))
			this.players.set(busName, {
				busName,
				identity: p.identity,
				status: p.status,
				index,
				metadata: {},
				artUrl: null,
				volume: DEMO_VOLUME,
				shuffle: false,
				loop: Loop.NONE,
			})
		}
		for (const player of this.players.values()) this.setTrack(player, player.index)
		this.updateActivePlayer()
	}

	setTrack(player, index) {
		const count = this.tracks.length
		player.index = ((index % count) + count) % count
		const track = this.tracks[player.index]
		player.length = track.length_s
		this.setPosition(player, 0)
		player.metadata = {
			'xesam:title': track.title,
			'xesam:artist': [this.album.artist],
			'xesam:album': this.album.title,
			'mpris:length': track.length_s * 1000000,
			'mpris:trackid': `/demo/track/${player.index + 1}`,
		}
	}

	setPosition(player, seconds) {
		this.clocks.set(player.busName, { seconds: Math.max(0, seconds), readAt: Date.now(), rate: 1 })
	}

	/** Holds or runs the position from where it is now */
	setStatus(player, status) {
		this.setPosition(player, this.getTime(player.busName).position)
		player.status = status
	}

	connect() {
		this.emit('connected')
		this.emit('players-changed')
	}

	destroy() {}

	async refreshPlayers() {}

	/** Volume, shuffle and loop: the player block has already noted the new value */
	async writeField() {}

	async callMethod(busName, method, args) {
		const player = this.players.get(busName)
		switch (method) {
			case 'PlayPause':
				this.setStatus(player, player.status === 'Playing' ? 'Paused' : 'Playing')
				break
			case 'Play':
				this.setStatus(player, 'Playing')
				break
			case 'Pause':
				this.setStatus(player, 'Paused')
				break
			case 'Stop':
				this.setStatus(player, 'Stopped')
				this.setPosition(player, 0)
				break
			case 'Next':
				this.setTrack(player, player.index + 1)
				break
			case 'Previous':
				this.setTrack(player, player.index - 1)
				break
			case 'Seek':
				this.setPosition(player, this.getTime(busName).position + Number(args[0]) / 1000000)
				break
			default:
				throw new Error(`Unsupported MPRIS method: ${method}`)
		}
		this.updateActivePlayer()
		this.emit('players-changed')
	}
}

export { FakeMprisManager }
