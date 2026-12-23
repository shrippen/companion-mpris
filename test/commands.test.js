import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getActionDefinitions } from '../src/actions.js'
import { getFeedbackDefinitions } from '../src/feedbacks.js'
import { Command, Loop, MprisManager, Shuffle } from '../src/mpris.js'
import { getPresetDefinitions, getPresetStructure } from '../src/presets.js'
import { FakeBus, settle } from './fakeBus.js'

const VLC = 'org.mpris.MediaPlayer2.vlc'
const OTHER = 'org.mpris.MediaPlayer2.spotify'
const COMMAND_REFRESH_MS = 150
const HOLD_MS = 1000
const ANSWER_TIMEOUT_MS = 2000

/** A connected player block with one player that has these properties */
async function connect(t, properties) {
	t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] })
	const bus = new FakeBus({ [VLC]: { PlaybackStatus: 'Playing', ...properties } })
	const manager = new MprisManager()
	manager.openBus = () => bus
	manager.connect()
	await settle()
	return { bus, manager, player: () => manager.getPlayer(VLC) }
}

test('volume, shuffle and loop are read; what is missing is null', async (t) => {
	const { player } = await connect(t, { Volume: 0.55, LoopStatus: 'Track' })

	assert.equal(player().volume, 55)
	assert.equal(player().loop, Loop.TRACK)
	assert.equal(player().shuffle, null)
})

test('seek sends microseconds, also backwards', async (t) => {
	const { bus, manager } = await connect(t, {})

	await manager.sendCommand(VLC, Command.SEEK, 10)
	await manager.sendCommand(VLC, Command.SEEK, -2.5)

	assert.deepEqual(bus.calls, [['Seek', 10000000n], ['Seek', -2500000n]])
})

test('a player that does not describe itself is read and told what to do', async (t) => {
	const { bus, manager } = await connect(t, {})
	bus.undescribed.add(OTHER)
	bus.start(OTHER, { PlaybackStatus: 'Playing', Volume: 0.5 })
	await settle()
	assert.equal(manager.getPlayer(OTHER)?.status, 'Playing')

	await manager.sendCommand(OTHER, Command.SEEK, 10)
	await manager.sendCommand(OTHER, Command.SET_VOLUME, 30)

	assert.deepEqual(bus.calls, [
		['Seek', 10000000n],
		['Set', 'Volume', 'd', 0.3],
	])
})

test('every transport command reaches the player', async (t) => {
	const { bus, manager } = await connect(t, {})
	const { PLAY_PAUSE, PLAY, PAUSE, STOP, NEXT, PREVIOUS } = Command

	for (const command of [PLAY_PAUSE, PLAY, PAUSE, STOP, NEXT, PREVIOUS]) {
		await manager.sendCommand(VLC, command)
	}

	assert.deepEqual(bus.calls.flat(), ['PlayPause', 'Play', 'Pause', 'Stop', 'Next', 'Previous'])
})

test('volume is sent as 0 to 1 and stays in range', async (t) => {
	const { bus, manager } = await connect(t, { Volume: 0.97 })

	await manager.sendCommand(VLC, Command.CHANGE_VOLUME, 5)
	await manager.sendCommand(VLC, Command.SET_VOLUME, 30)
	await manager.sendCommand(VLC, Command.CHANGE_VOLUME, -50)

	assert.deepEqual(
		bus.calls.map((call) => call[3]),
		[1, 0.3, 0],
	)
	assert.equal(bus.calls[0][2], 'd')
})

test('turning up does not make a player above 100 % quieter', async (t) => {
	const { manager, player } = await connect(t, { Volume: 1.25 })

	await manager.sendCommand(VLC, Command.CHANGE_VOLUME, 5)

	assert.equal(player().volume, 125)
})

test('fast dial ticks add up', async (t) => {
	const { manager, player } = await connect(t, { Volume: 0.2 })

	for (let i = 0; i < 6; i++) {
		manager.sendCommand(VLC, Command.CHANGE_VOLUME, 5)
		await Promise.resolve()
	}
	await settle()
	await settle()

	assert.equal(player().volume, 50)
})

test('dial ticks add up when the player takes over each value late', async (t) => {
	const { bus, manager, player } = await connect(t, { Volume: 0.2 })
	bus.delay = 50
	const sent = () => bus.calls.map((call) => Math.round(call[3] * 100))

	for (let i = 0; i < 10; i++) {
		await manager.sendCommand(VLC, Command.CHANGE_VOLUME, 5)
		t.mock.timers.tick(20)
		await settle()
	}
	assert.deepEqual(sent(), [25, 30, 35, 40, 45, 50, 55, 60, 65, 70])

	t.mock.timers.tick(HOLD_MS)
	await settle()
	assert.equal(player().volume, 70)
})

test('a value read before the last tick does not come back while another player hangs', async (t) => {
	const { bus, manager, player } = await connect(t, { Volume: 0.2 })
	bus.start(OTHER, { PlaybackStatus: 'Playing', Volume: 0.5 })
	await settle()
	bus.silent.add(OTHER)

	for (let i = 0; i < 6; i++) {
		await manager.sendCommand(VLC, Command.CHANGE_VOLUME, 5)
		await settle()
		t.mock.timers.tick(50)
	}
	t.mock.timers.tick(ANSWER_TIMEOUT_MS)
	await settle()
	assert.equal(player().volume, 50)

	await manager.sendCommand(VLC, Command.CHANGE_VOLUME, 5)
	assert.equal(Math.round(bus.players[VLC].Volume * 100), 55)
})

test('what the player made of a set value shows in the end', async (t) => {
	const { bus, manager, player } = await connect(t, { Volume: 0.2 })
	bus.delay = Infinity // takes the call, changes nothing

	await manager.sendCommand(VLC, Command.SET_VOLUME, 80)
	assert.equal(player().volume, 80)

	bus.delay = 0
	t.mock.timers.tick(HOLD_MS)
	await settle()
	assert.equal(player().volume, 20)
})

test('other values are taken over while a dial turns', async (t) => {
	const { bus, manager, player } = await connect(t, { Volume: 0.2 })
	bus.delay = 50

	await manager.sendCommand(VLC, Command.CHANGE_VOLUME, 5)
	bus.change(VLC, 'PlaybackStatus', 'Paused')
	await manager.sendCommand(VLC, Command.CHANGE_VOLUME, 5)
	await settle()

	assert.equal(player().status, 'Paused')
	assert.equal(player().volume, 30)
})

test('shuffle toggles and can be set', async (t) => {
	const { bus, manager } = await connect(t, { Shuffle: true })

	await manager.sendCommand(VLC, Command.SHUFFLE, Shuffle.TOGGLE)
	await manager.sendCommand(VLC, Command.SHUFFLE, Shuffle.ON)

	assert.deepEqual(bus.calls, [['Set', 'Shuffle', 'b', false], ['Set', 'Shuffle', 'b', true]])
})

test('repeat steps through off, playlist, track', async (t) => {
	const { manager, player } = await connect(t, { LoopStatus: 'None' })
	const seen = []

	for (let i = 0; i < 3; i++) {
		await manager.sendCommand(VLC, Command.LOOP, Loop.NEXT_MODE)
		seen.push(player().loop)
	}

	assert.deepEqual(seen, [Loop.PLAYLIST, Loop.TRACK, Loop.NONE])
})

test('a player without the control, or a value that is no number, gives an error and sends nothing', async (t) => {
	const { bus, manager } = await connect(t, {})

	await assert.rejects(manager.sendCommand(VLC, Command.CHANGE_VOLUME, 5), /has no volume control/)
	await assert.rejects(manager.sendCommand(VLC, Command.SHUFFLE, Shuffle.TOGGLE), /has no shuffle control/)
	await assert.rejects(manager.sendCommand(VLC, Command.SEEK, 'abc'), /not a number/)
	assert.deepEqual(bus.calls, [])
})

test('an empty value does not mute the player', async (t) => {
	const { bus, manager } = await connect(t, { Volume: 0.75 })

	for (const empty of ['', ' ', null, undefined]) {
		await assert.rejects(manager.sendCommand(VLC, Command.SET_VOLUME, empty), /not a number/)
	}
	assert.deepEqual(bus.calls, [])
})

test('a value the player refuses is taken back', async (t) => {
	const { bus, manager, player } = await connect(t, { Volume: 0.5 })
	bus.refuses = true

	await assert.rejects(manager.sendCommand(VLC, Command.SET_VOLUME, 80), /refused/)
	t.mock.timers.tick(COMMAND_REFRESH_MS)
	await settle()

	assert.equal(player().volume, 50)
})

test('every action sends its option to the chosen player', async () => {
	const sent = []
	const self = { mpris: new MprisManager(), log: assert.fail }
	self.mpris.sendCommand = async (...args) => sent.push(args)
	const actions = getActionDefinitions(self)

	await actions.seek.callback({ options: { player: VLC, seconds: -10 } })
	await actions.set_volume.callback({ options: { player: 'auto', volume: 40 } })
	await actions.play.callback({ options: { player: 'auto' } })

	assert.deepEqual(sent, [
		[VLC, Command.SEEK, -10],
		['auto', Command.SET_VOLUME, 40],
		['auto', Command.PLAY, undefined],
	])
})

test('shuffle and repeat light up only for what the player reports', async (t) => {
	const { manager } = await connect(t, { Shuffle: true, LoopStatus: 'Playlist' })
	const { shuffle, loop } = getFeedbackDefinitions({ mpris: manager })

	assert.equal(shuffle.callback({ options: { player: 'auto' } }), true)
	assert.equal(shuffle.callback({ options: { player: 'gone' } }), false)
	assert.equal(loop.callback({ options: { player: 'auto', mode: Loop.PLAYLIST } }), true)
	assert.equal(loop.callback({ options: { player: 'auto', mode: Loop.TRACK } }), false)
})

test('presets name actions and feedbacks that exist, and each is listed', () => {
	const self = { mpris: new MprisManager() }
	const actions = getActionDefinitions(self)
	const feedbacks = getFeedbackDefinitions(self)
	const presets = getPresetDefinitions()

	for (const preset of Object.values(presets)) {
		const { down, rotate_left = [], rotate_right = [] } = preset.steps[0]
		for (const action of [...down, ...rotate_left, ...rotate_right]) {
			const known = actions[action.actionId].options.map((option) => option.id)
			assert.deepEqual(Object.keys(action.options), known)
		}
		for (const feedback of preset.feedbacks) {
			const known = feedbacks[feedback.feedbackId].options.map((option) => option.id)
			assert.deepEqual(Object.keys(feedback.options), known)
		}
	}

	const listed = getPresetStructure().flatMap((section) => section.definitions)
	assert.deepEqual(listed.toSorted(), Object.keys(presets).toSorted())
})
