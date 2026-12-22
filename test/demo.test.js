import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Command, Loop, MprisManager, Shuffle } from '../src/mpris.js'
import { FakeMprisManager } from '../demo/fakeMpris.js'
import { setStatus } from './helpers.js'

// Methods only the demo has.
const DEMO_ONLY = ['constructor', 'setTrack', 'setPosition', 'setStatus']

// demo/patch.js copies these onto MprisManager: a renamed method would stay unpatched.
// patch.js is not imported, it changes the prototype.
test('every method the demo replaces exists in the player block', () => {
	const replaced = Object.getOwnPropertyNames(FakeMprisManager.prototype).filter((name) => !DEMO_ONLY.includes(name))
	const missing = replaced.filter((name) => !Object.hasOwn(MprisManager.prototype, name))

	assert.deepEqual(missing, [])
})

test('play/pause twice on auto reaches the same player', async () => {
	const manager = new FakeMprisManager()
	const [first, second] = manager.listPlayers()
	setStatus(manager, first.busName, 'Paused')
	setStatus(manager, second.busName, 'Playing')

	await manager.sendCommand('auto', Command.PLAY_PAUSE)
	await manager.sendCommand('auto', Command.PLAY_PAUSE)

	assert.equal(second.status, 'Playing')
	assert.equal(first.status, 'Paused')
})

test('volume, shuffle and repeat work on the demo players', async () => {
	const manager = new FakeMprisManager()
	const player = manager.getPlayer(manager.resolveBusName('auto'))
	await manager.sendCommand('auto', Command.SET_VOLUME, 30)
	await manager.sendCommand('auto', Command.SHUFFLE, Shuffle.TOGGLE)
	await manager.sendCommand('auto', Command.LOOP, Loop.TRACK)
	await manager.sendCommand('auto', Command.SEEK, 10)

	assert.equal(player.volume, 30)
	assert.equal(player.shuffle, true)
	assert.equal(player.loop, Loop.TRACK)
})

test('seek moves the demo player, pause holds it', async (t) => {
	t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
	const manager = new FakeMprisManager()
	const busName = manager.resolveBusName('auto')

	await manager.sendCommand(busName, Command.SEEK, 10)
	t.mock.timers.tick(5000)
	await manager.sendCommand(busName, Command.PAUSE)
	t.mock.timers.tick(5000)

	assert.equal(manager.getTime(busName).position, 15)
})

test('seek in the demo stops at the start of the track', async (t) => {
	t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
	const manager = new FakeMprisManager()
	const busName = manager.resolveBusName('auto')

	await manager.sendCommand(busName, Command.SEEK, -10)
	t.mock.timers.tick(5000)

	assert.equal(manager.getTime(busName).position, 5)
})
