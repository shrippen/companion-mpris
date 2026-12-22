import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MprisManager } from '../src/mpris.js'
import { FakeBus, settle } from './fakeBus.js'

const VLC = 'org.mpris.MediaPlayer2.vlc'
const SPOTIFY = 'org.mpris.MediaPlayer2.spotify'

/** A connected player block; no timer runs unless the test ticks it */
async function connect(t, players) {
	t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
	const bus = new FakeBus(players)
	const manager = new MprisManager()
	manager.openBus = () => bus
	manager.connect()
	await settle()

	const seen = []
	manager.on('players-changed', () => seen.push(manager.listPlayers().map((p) => p.status)))
	return { bus, manager, seen }
}

test('the bus is asked for the signals of players and of their start and end', async (t) => {
	const { bus } = await connect(t, {})

	assert.equal(bus.rules.length, 2)
	assert.match(bus.rules[0], /PropertiesChanged/)
	assert.match(bus.rules[1], /NameOwnerChanged/)
})

test('a new playback status arrives without a poll', async (t) => {
	const { bus, seen } = await connect(t, { [VLC]: { PlaybackStatus: 'Playing' } })

	bus.change(VLC, 'PlaybackStatus', 'Paused')
	await settle()

	assert.deepEqual(seen, [['Paused']])
})

test('a player that starts or closes is noticed without a poll', async (t) => {
	const { bus, seen } = await connect(t, { [VLC]: { PlaybackStatus: 'Paused' } })

	bus.start(SPOTIFY, { PlaybackStatus: 'Playing' })
	await settle()
	bus.close(VLC)
	await settle()

	assert.deepEqual(seen, [['Paused', 'Playing'], ['Playing']])
})

test('signals of other programs are not read', async (t) => {
	const { bus } = await connect(t, {})
	const before = bus.reads

	bus.announce('org.freedesktop.DBus', 'NameOwnerChanged', ['org.kde.kate', '', ':1.9'], '/org/freedesktop/DBus')
	await settle()

	assert.equal(bus.reads, before)
})

test('a burst of signals is read once more, not once each', async (t) => {
	const { bus, seen } = await connect(t, { [VLC]: { PlaybackStatus: 'Playing' } })
	const before = bus.reads

	for (let i = 0; i < 20; i++) {
		bus.change(VLC, 'Metadata', { 'xesam:title': `Song ${i}` })
	}
	await settle()
	await settle()

	assert.equal(bus.reads - before, 2)
	assert.ok(seen.length > 0)
})
