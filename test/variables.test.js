import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MprisManager } from '../src/mpris.js'
import { computeVariableValues } from '../src/variables.js'
import { addPlayer } from './helpers.js'

const NO_TIME = {
	track_position: '',
	track_length: '',
	track_remaining: '',
	track_position_s: '',
	track_length_s: '',
	track_remaining_s: '',
	track_progress: '',
}

/** The variable values with a single playing player that reports this metadata */
function valuesFor(metadata) {
	const manager = new MprisManager()
	addPlayer(manager, 'vlc', 'Playing', metadata, 'VLC')

	return computeVariableValues(manager)
}

test('without a player the texts are empty and the state is Stopped', () => {
	assert.deepEqual(computeVariableValues(new MprisManager()), {
		player_name: '',
		playback_status: 'Stopped',
		track_title: '',
		track_artist: '',
		track_album: '',
		volume: '',
		shuffle: '',
		loop: '',
		...NO_TIME,
	})
})

test('title and album come from the metadata', () => {
	const values = valuesFor({ 'xesam:title': 'Song', 'xesam:album': 'Record' })

	assert.equal(values.track_title, 'Song')
	assert.equal(values.track_album, 'Record')
})

test('a list of artists is joined with commas', () => {
	assert.equal(valuesFor({ 'xesam:artist': ['A', 'B'] }).track_artist, 'A, B')
})

test('an artist given as text stays as it is', () => {
	assert.equal(valuesFor({ 'xesam:artist': 'A' }).track_artist, 'A')
})

test('missing metadata gives empty texts', () => {
	assert.deepEqual(valuesFor({}), {
		player_name: 'VLC',
		playback_status: 'Playing',
		track_title: '',
		track_artist: '',
		track_album: '',
		volume: '',
		shuffle: '',
		loop: '',
		...NO_TIME,
	})
})

test('volume, shuffle and repeat are shown, 0 % and Off too', () => {
	const manager = new MprisManager()
	addPlayer(manager, 'vlc', 'Playing')
	Object.assign(manager.getPlayer('vlc'), { volume: 0, shuffle: false, loop: 'Track' })

	const values = computeVariableValues(manager)
	assert.equal(values.volume, 0)
	assert.equal(values.shuffle, 'Off')
	assert.equal(values.loop, 'Track')
})
