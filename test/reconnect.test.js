import { test } from 'node:test'
import assert from 'node:assert/strict'
import { InstanceStatus } from '@companion-module/base'
import MprisInstance from '../src/index.js'
import { MprisManager } from '../src/mpris.js'
import { FakeBus, settle } from './fakeBus.js'

const VLC = 'org.mpris.MediaPlayer2.vlc'
const SPOTIFY = 'org.mpris.MediaPlayer2.spotify'
const RETRY_MS = 5000
const ANSWER_TIMEOUT_MS = 2000

/** The module outside Companion: keeps the last status, ignores the definitions */
function makeInstance() {
	const instance = Object.create(MprisInstance.prototype)
	const ignore = () => {}
	return Object.assign(instance, {
		log: ignore,
		setActionDefinitions: ignore,
		setFeedbackDefinitions: ignore,
		setVariableDefinitions: ignore,
		setPresetDefinitions: ignore,
		setVariableValues: (values) => (instance.values = { ...instance.values, ...values }),
		checkAllFeedbacks: ignore,
		updateStatus: (status) => (instance.status = status),
	})
}

/** Starts the module; every connection attempt takes the next entry: a bus, or an error to throw */
async function start(t, attempts) {
	t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] })
	t.mock.method(MprisManager.prototype, 'openBus', () => {
		const next = attempts.shift()
		if (next instanceof Error) {
			throw next
		}
		return next
	})

	const instance = makeInstance()
	instance.init({})
	await settle()
	return instance
}

test('a lost bus is reported, its players go, and the module connects again', async (t) => {
	const first = new FakeBus({ [VLC]: { PlaybackStatus: 'Playing' } })
	const second = new FakeBus({ [VLC]: { PlaybackStatus: 'Paused' } })
	const instance = await start(t, [first, second])
	assert.equal(instance.status, InstanceStatus.Ok)

	first.emit('error', new Error('Tried to write a message to a closed stream'))
	assert.equal(instance.status, InstanceStatus.ConnectionFailure)
	assert.equal(instance.values.player_name, '')

	t.mock.timers.tick(RETRY_MS)
	await settle()
	assert.equal(instance.status, InstanceStatus.Ok)
	assert.equal(instance.values.playback_status, 'Paused')
})

test('a bus that is not there at the start is tried again until it is', async (t) => {
	const instance = await start(t, [new Error('ENOENT'), new Error('ENOENT'), new FakeBus()])
	assert.equal(instance.status, InstanceStatus.ConnectionFailure)

	t.mock.timers.tick(RETRY_MS)
	await settle()
	assert.equal(instance.status, InstanceStatus.ConnectionFailure)

	t.mock.timers.tick(RETRY_MS)
	await settle()
	assert.equal(instance.status, InstanceStatus.Ok)
})

test('a call that fails without an error event counts as lost too', async (t) => {
	const bus = new FakeBus()
	const instance = await start(t, [bus, new FakeBus()])

	bus.lost = new Error('Cannot send message, stream is closed')
	await instance.mpris.refreshPlayers()

	assert.equal(instance.status, InstanceStatus.ConnectionFailure)
})

test('a player that never answers does not hold up the others', async (t) => {
	const bus = new FakeBus({ [SPOTIFY]: { PlaybackStatus: 'Paused' }, [VLC]: { PlaybackStatus: 'Playing' } })
	bus.silent.add(SPOTIFY)

	const instance = await start(t, [bus])
	assert.equal(instance.status, InstanceStatus.Ok)

	t.mock.timers.tick(ANSWER_TIMEOUT_MS)
	await settle()
	assert.equal(instance.values.playback_status, 'Playing')
})

test('metadata with a nested 64-bit number is read like any other', async (t) => {
	const Metadata = { 'x:nested': { value: [1n, 2n] } }
	const bus = new FakeBus({ [SPOTIFY]: { PlaybackStatus: 'Paused', Metadata }, [VLC]: { PlaybackStatus: 'Playing' } })
	const instance = await start(t, [bus])

	bus.players[VLC].PlaybackStatus = 'Paused'
	await instance.mpris.refreshPlayers()

	assert.equal(instance.mpris.getPlayer(VLC).status, 'Paused')
})

test('an error while the module takes over the players is logged, not thrown', async (t) => {
	const bus = new FakeBus({ [VLC]: { PlaybackStatus: 'Playing' } })
	const instance = await start(t, [bus])
	const logged = []
	instance.mpris.log = (level) => logged.push(level)
	instance.setVariableValues = () => {
		throw new Error('broken')
	}

	bus.players[VLC].PlaybackStatus = 'Paused'
	await instance.mpris.refreshPlayers()

	assert.deepEqual(logged, ['error'])
})

test('a bus that never answers counts as lost', async (t) => {
	const bus = new FakeBus()
	bus.getProxyObject = () => new Promise(() => {})

	const instance = await start(t, [bus])
	t.mock.timers.tick(ANSWER_TIMEOUT_MS)
	await settle()

	assert.equal(instance.status, InstanceStatus.ConnectionFailure)
})

test('a bus lost while a player answers does not bring its players back', async (t) => {
	const bus = new FakeBus({ [VLC]: { PlaybackStatus: 'Playing' } })
	const instance = await start(t, [bus])

	const readPlayerInfo = instance.mpris.readPlayerInfo
	instance.mpris.readPlayerInfo = async (busName) => {
		const info = await readPlayerInfo.call(instance.mpris, busName)
		bus.emit('error', new Error('closed'))
		return info
	}
	await instance.mpris.refreshPlayers()

	assert.deepEqual(instance.mpris.listPlayers(), [])
})

test('after destroy nothing connects again', async (t) => {
	const attempts = [new Error('ENOENT'), new FakeBus()]
	const instance = await start(t, attempts)

	await instance.destroy()
	t.mock.timers.tick(RETRY_MS)

	assert.equal(attempts.length, 1)
})

test('the time variables move on by themselves and stop with the module', async (t) => {
	const Metadata = { 'mpris:length': { value: 60000000n } }
	const bus = new FakeBus({ [VLC]: { PlaybackStatus: 'Playing', Metadata, Position: 0n } })
	const instance = await start(t, [bus])

	t.mock.timers.tick(3000)
	assert.equal(instance.values.track_remaining, '0:57')

	await instance.destroy()
	t.mock.timers.tick(3000)
	assert.equal(instance.values.track_remaining, '0:57')
})
