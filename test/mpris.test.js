import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Command, MprisManager } from '../src/mpris.js'
import { getPlayerChoices } from '../src/choices.js'
import { addPlayer, setStatus } from './helpers.js'

test('auto prefers the playing player over a paused one', () => {
	const manager = new MprisManager()
	addPlayer(manager, 'paused', 'Paused')
	addPlayer(manager, 'playing', 'Playing')

	assert.equal(manager.resolveBusName('auto'), 'playing')
})

test('auto takes the first player when none plays', () => {
	const manager = new MprisManager()
	addPlayer(manager, 'first', 'Stopped')
	addPlayer(manager, 'second', 'Paused')

	assert.equal(manager.resolveBusName('auto'), 'first')
})

test('no player resolves to null', () => {
	assert.equal(new MprisManager().resolveBusName('auto'), null)
})

test('auto stays with the player that was paused last', () => {
	const manager = new MprisManager()
	addPlayer(manager, 'first', 'Paused')
	addPlayer(manager, 'second', 'Playing')

	setStatus(manager, 'second', 'Paused')

	assert.equal(manager.resolveBusName('auto'), 'second')
})

test('auto follows the player that started last', () => {
	const manager = new MprisManager()
	addPlayer(manager, 'first', 'Playing')
	addPlayer(manager, 'second', 'Paused')

	setStatus(manager, 'second', 'Playing')

	assert.equal(manager.resolveBusName('auto'), 'second')
})

test('auto goes back to the player that still plays, and stays there', () => {
	const manager = new MprisManager()
	addPlayer(manager, 'first', 'Playing')
	addPlayer(manager, 'second', 'Playing')

	setStatus(manager, 'second', 'Paused')
	assert.equal(manager.resolveBusName('auto'), 'first')

	setStatus(manager, 'first', 'Paused')
	assert.equal(manager.resolveBusName('auto'), 'first')
})

test('auto takes the first player when the active one closed', () => {
	const manager = new MprisManager()
	addPlayer(manager, 'first', 'Paused')
	addPlayer(manager, 'second', 'Playing')

	manager.players.delete('second')
	manager.updateActivePlayer()

	assert.equal(manager.resolveBusName('auto'), 'first')
})

test('auto works while a new player is still being read', () => {
	const manager = new MprisManager()
	addPlayer(manager, 'known', 'Paused')

	// refreshPlayers has added it, but not yet ranked it
	manager.players.set('new', { busName: 'new', identity: 'New', status: 'Paused', metadata: {} })

	assert.equal(manager.resolveBusName('auto'), 'known')
})

test('a chosen playing player wins over an earlier playing one', () => {
	const manager = new MprisManager()
	addPlayer(manager, 'first', 'Playing')
	addPlayer(manager, 'chosen', 'Playing')

	assert.equal(manager.resolveBusName('chosen'), 'chosen')
})

test('a chosen player that is not running is not replaced by another', () => {
	const manager = new MprisManager()
	addPlayer(manager, 'browser', 'Playing')

	assert.equal(manager.resolveBusName('spotify'), null)
})

test('a command for a player that is not running reaches no other player', async () => {
	const manager = new MprisManager()
	const reached = []
	manager.bus = { getProxyObject: async (busName) => reached.push(busName) }
	addPlayer(manager, 'browser', 'Playing')

	await assert.rejects(manager.sendCommand('spotify', Command.PAUSE), /spotify was not found/)
	assert.deepEqual(reached, [])
})

const FIREFOX = 'org.mpris.MediaPlayer2.firefox'
const CHROMIUM = 'org.mpris.MediaPlayer2.chromium'
const VLC = 'org.mpris.MediaPlayer2.vlc'

test('a chosen player is found again with a new instance number', () => {
	const manager = new MprisManager()
	addPlayer(manager, `${FIREFOX}.instance_1_207`, 'Paused', {}, 'Firefox')

	assert.equal(manager.resolveBusName(`${FIREFOX}|Firefox`), `${FIREFOX}.instance_1_207`)
	// As 1.0.0 saved it, with the old number
	assert.equal(manager.resolveBusName(`${FIREFOX}.instance_1_94`), `${FIREFOX}.instance_1_207`)
})

test('an instance that still runs is taken as chosen', () => {
	const manager = new MprisManager()
	addPlayer(manager, `${FIREFOX}.instance1`, 'Playing', {}, 'Firefox')
	addPlayer(manager, `${FIREFOX}.instance2`, 'Paused', {}, 'Firefox')

	assert.equal(manager.resolveBusName(`${FIREFOX}.instance2`), `${FIREFOX}.instance2`)
})

test('an identity may contain the separator', () => {
	const manager = new MprisManager()
	addPlayer(manager, `${FIREFOX}.instance1`, 'Playing', {}, 'A | B')

	assert.equal(manager.resolveBusName(`${FIREFOX}|A | B`), `${FIREFOX}.instance1`)
})

test('programs that share a bus name are told apart by their identity', () => {
	const manager = new MprisManager()
	addPlayer(manager, `${CHROMIUM}.instance10`, 'Paused', {}, 'Chrome')
	addPlayer(manager, `${CHROMIUM}.instance20`, 'Playing', {}, 'Tidal')

	assert.equal(manager.resolveBusName(`${CHROMIUM}|Chrome`), `${CHROMIUM}.instance10`)
	assert.equal(manager.resolveBusName(`${CHROMIUM}|Spotify`), null)
	assert.equal(manager.resolveBusName(`${CHROMIUM}.instance9`), null)
})

test('of several instances the one that starts last is taken', () => {
	const manager = new MprisManager()
	addPlayer(manager, `${FIREFOX}.instance1`, 'Playing', {}, 'Firefox')
	addPlayer(manager, `${FIREFOX}.instance2`, 'Playing', {}, 'Firefox')

	assert.equal(manager.resolveBusName(`${FIREFOX}|Firefox`), `${FIREFOX}.instance2`)
})

test('a paused instance is resumed, also when another program started meanwhile', () => {
	const manager = new MprisManager()
	addPlayer(manager, `${FIREFOX}.instance1`, 'Paused', {}, 'Firefox')
	addPlayer(manager, `${FIREFOX}.instance2`, 'Playing', {}, 'Firefox')
	addPlayer(manager, VLC, 'Playing')

	setStatus(manager, `${FIREFOX}.instance2`, 'Paused')

	assert.equal(manager.resolveBusName(`${FIREFOX}|Firefox`), `${FIREFOX}.instance2`)
})

test('a player whose name only starts the same is not taken', () => {
	const manager = new MprisManager()
	addPlayer(manager, `${FIREFOX}_dev.instance1`, 'Playing', {}, 'Firefox')

	assert.equal(manager.resolveBusName(`${FIREFOX}|Firefox`), null)
})

test('the dropdown offers each program once, without its instance number', () => {
	const manager = new MprisManager()
	addPlayer(manager, `${CHROMIUM}.instance1`, 'Playing', {}, 'Chrome')
	addPlayer(manager, `${CHROMIUM}.instance2`, 'Playing', {}, 'Chrome')
	addPlayer(manager, `${CHROMIUM}.instance3`, 'Playing', {}, 'Tidal')
	addPlayer(manager, VLC, 'Playing', {}, 'VLC')

	assert.deepEqual(getPlayerChoices(manager).slice(1), [
		{ id: `${CHROMIUM}|Chrome`, label: 'Chrome' },
		{ id: `${CHROMIUM}|Tidal`, label: 'Tidal' },
		{ id: VLC, label: 'VLC' },
	])
})

test('metadata variants are unwrapped and BigInt becomes Number', () => {
	const metadata = new MprisManager().unwrapMetadata({
		'xesam:title': { signature: 's', value: 'Song' },
		'mpris:length': { signature: 'x', value: 1000000n },
	})

	assert.deepEqual(metadata, { 'xesam:title': 'Song', 'mpris:length': 1000000 })
})

test('missing metadata unwraps to an empty object', () => {
	const manager = new MprisManager()

	assert.deepEqual(manager.unwrapMetadata(undefined), {})
	assert.deepEqual(manager.unwrapMetadata({}), {})
})
