import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MprisManager } from '../src/mpris.js'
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

	await assert.rejects(manager.pause('spotify'), /spotify was not found/)
	assert.deepEqual(reached, [])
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
