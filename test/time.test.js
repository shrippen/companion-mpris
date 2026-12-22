import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MprisManager } from '../src/mpris.js'
import { computeTimeValues } from '../src/variables.js'
import { FakeBus, settle } from './fakeBus.js'

const VLC = 'org.mpris.MediaPlayer2.vlc'
const SECOND = 1000000n // in microseconds, as MPRIS counts

/** A connected player block with one player; Date and timers stand still until ticked */
async function connect(t, properties) {
	t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] })
	const bus = new FakeBus({ [VLC]: properties })
	const manager = new MprisManager()
	manager.openBus = () => bus
	manager.connect()
	await settle()
	return { bus, manager, values: () => computeTimeValues(manager) }
}

/** A playing track of this length at this position, in seconds */
function track(length, position, more = {}) {
	return {
		PlaybackStatus: 'Playing',
		Metadata: { 'mpris:length': { value: BigInt(length) * SECOND } },
		Position: BigInt(position) * SECOND,
		...more,
	}
}

test('position, length and remaining are shown as text, seconds and percent', async (t) => {
	const { values } = await connect(t, track(260, 65))

	assert.deepEqual(values(), {
		track_position: '1:05',
		track_length: '4:20',
		track_remaining: '3:15',
		track_position_s: 65,
		track_length_s: 260,
		track_remaining_s: 195,
		track_progress: 25,
	})
})

test('the position counts on while the track plays, up to its end', async (t) => {
	const { values } = await connect(t, track(72, 65))

	t.mock.timers.tick(5000)
	assert.equal(values().track_remaining, '0:02')

	t.mock.timers.tick(4000)
	assert.equal(values().track_remaining_s, 0)
	assert.equal(values().track_progress, 100)
})

test('the position stands still while the track is paused', async (t) => {
	const { values } = await connect(t, track(100, 40, { PlaybackStatus: 'Paused' }))

	t.mock.timers.tick(5000)

	assert.equal(values().track_position_s, 40)
})

test('the position follows the playback rate', async (t) => {
	const { values } = await connect(t, track(100, 40, { Rate: 2 }))

	t.mock.timers.tick(5000)

	assert.equal(values().track_position_s, 50)
})

test('a jump within the track is noticed without a poll', async (t) => {
	const { bus, values } = await connect(t, track(100, 40))

	bus.players[VLC].Position = 90n * SECOND
	bus.announce('org.mpris.MediaPlayer2.Player', 'Seeked', [90n * SECOND])
	await settle()

	assert.equal(values().track_position_s, 90)
})

test('a live stream has a position but no length, over an hour too', async (t) => {
	const { values } = await connect(t, track(0, 3725))

	assert.equal(values().track_position, '1:02:05')
	assert.equal(values().track_length, '')
	assert.equal(values().track_remaining, '')
	assert.equal(values().track_progress, '')
})

test('the length Chrome gives a live stream counts as none', async (t) => {
	const Metadata = { 'mpris:length': { value: 2n ** 63n - 1n } }
	const { values } = await connect(t, track(0, 5, { Metadata }))

	assert.equal(values().track_position, '0:05')
	assert.equal(values().track_length, '')
	assert.equal(values().track_remaining, '')
})

test('the time remaining ends at zero, also with parts of a second', async (t) => {
	const Metadata = { 'mpris:length': { value: 259600000n } }
	const { values } = await connect(t, track(0, 258, { Metadata }))

	t.mock.timers.tick(5000)

	assert.equal(values().track_remaining, '0:00')
})

test('without a player or a position nothing is shown', async (t) => {
	const { bus, values } = await connect(t, { PlaybackStatus: 'Playing' })
	assert.equal(values().track_position, '')

	bus.close(VLC)
	await settle()
	assert.equal(values().track_position_s, '')
})

test('a moving position alone is no change of the players', async (t) => {
	const { bus, manager } = await connect(t, track(100, 40))
	manager.on('players-changed', assert.fail)

	bus.players[VLC].Position = 41n * SECOND
	await manager.refreshPlayers()
})
