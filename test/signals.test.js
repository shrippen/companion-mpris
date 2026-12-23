import { test } from 'node:test'
import assert from 'node:assert/strict'
import MprisInstance from '../src/index.js'
import { MprisManager } from '../src/mpris.js'
import { FakeBus, settle } from './fakeBus.js'

const VLC = 'org.mpris.MediaPlayer2.vlc'
const SPOTIFY = 'org.mpris.MediaPlayer2.spotify'
const UNREAD_RETRY_MS = 500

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

	assert.equal(bus.rules.length, 3)
	assert.match(bus.rules[0], /PropertiesChanged/)
	assert.match(bus.rules[1], /Seeked/)
	assert.match(bus.rules[2], /NameOwnerChanged/)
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

test('a player that takes its name before it can answer is read again soon', async (t) => {
	const { bus, seen } = await connect(t, {})
	const answer = bus.getProxyObject
	bus.getProxyObject = async (busName) => {
		if (busName === VLC) {
			throw new Error('no such object')
		}
		return answer.call(bus, busName)
	}

	bus.start(VLC, { PlaybackStatus: 'Playing' })
	await settle()
	assert.deepEqual(seen, [])

	bus.getProxyObject = answer
	t.mock.timers.tick(UNREAD_RETRY_MS)
	await settle()
	assert.deepEqual(seen, [['Playing']])
})

test('a player that knows none of its properties yet is read again soon', async (t) => {
	const { bus, seen } = await connect(t, {})

	bus.start(VLC, {})
	await settle()
	assert.deepEqual(seen, [])

	bus.players[VLC] = { PlaybackStatus: 'Playing' }
	t.mock.timers.tick(UNREAD_RETRY_MS)
	await settle()
	assert.deepEqual(seen, [['Playing']])
})

test('a name that never answers is not read again forever', async (t) => {
	const { bus } = await connect(t, {})
	const answer = bus.getProxyObject
	bus.getProxyObject = async (busName) => {
		if (busName === VLC) {
			throw new Error('no such object')
		}
		return answer.call(bus, busName)
	}

	bus.start(VLC, {})
	for (let i = 0; i < 15; i++) {
		await settle()
		t.mock.timers.tick(UNREAD_RETRY_MS)
	}
	const before = bus.reads
	t.mock.timers.tick(UNREAD_RETRY_MS)
	await settle()

	assert.equal(bus.reads, before)
})

test('actions and feedbacks are registered again only for other players', async (t) => {
	const { bus, manager } = await connect(t, { [VLC]: { PlaybackStatus: 'Playing' } })
	const instance = Object.create(MprisInstance.prototype)
	let registered = 0
	Object.assign(instance, { mpris: manager, setActionDefinitions: () => registered++, setFeedbackDefinitions: () => {} })
	manager.on('players-changed', () => instance.updateChoices())

	instance.updateChoices()
	bus.change(VLC, 'PlaybackStatus', 'Paused')
	await settle()
	assert.equal(registered, 1)

	bus.start(SPOTIFY, { PlaybackStatus: 'Paused' })
	await settle()
	assert.equal(registered, 2)
})
