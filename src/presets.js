import { combineRgb } from '@companion-module/base'
import { Loop, Shuffle } from './mpris.js'

const COLOR_WHITE = combineRgb(255, 255, 255)
const COLOR_BLACK = combineRgb(0, 0, 0)
const COLOR_DARK_GREY = combineRgb(30, 30, 30)
const COLOR_GREEN = combineRgb(0, 170, 0)

function baseStyle(text) {
	return {
		text,
		size: '18',
		color: COLOR_WHITE,
		bgcolor: COLOR_DARK_GREY,
	}
}

const SEEK_STEP_S = 10
const VOLUME_STEP = 5

function simpleButton(id, name, text, actionId, options = {}) {
	return {
		[id]: {
			type: 'simple',
			name,
			style: baseStyle(text),
			steps: [
				{
					down: [{ actionId, options: { player: 'auto', ...options } }],
					up: [],
				},
			],
			feedbacks: [],
		},
	}
}

/** A button that lights up while what it switches is on */
function switchButton(id, name, text, action, ...feedbacks) {
	const [actionId, actionOptions] = action
	const preset = simpleButton(id, name, text, actionId, actionOptions)
	preset[id].feedbacks = feedbacks.map(([feedbackId, feedbackOptions]) => ({
		feedbackId,
		options: { player: 'auto', ...feedbackOptions },
		style: { bgcolor: COLOR_GREEN, color: COLOR_BLACK },
	}))
	return preset
}

/** For a dial: turn changes the volume, press plays or pauses */
function volumeDial() {
	const turn = (change) => [{ actionId: 'change_volume', options: { player: 'auto', change } }]
	const preset = simpleButton('volume_dial', 'Volume dial', 'VOL\n$(mpris:volume) %', 'play_pause')
	Object.assign(preset.volume_dial.steps[0], { rotate_left: turn(-VOLUME_STEP), rotate_right: turn(VOLUME_STEP) })
	return preset
}

/** Shows the cover, press plays or pauses. The title tells what plays when there is no cover */
function coverButton() {
	const preset = simpleButton('cover', 'Cover', '$(mpris:track_title)', 'play_pause')
	preset.cover.feedbacks = [{ feedbackId: 'cover', options: { player: 'auto' } }]
	return preset
}

function getPresetDefinitions() {
	return {
		...simpleButton('countdown', 'Time remaining', '$(mpris:track_title)\n$(mpris:track_remaining)', 'play_pause'),
		play_pause: {
			type: 'simple',
			name: 'Play/Pause',
			style: baseStyle('PLAY /\nPAUSE'),
			steps: [
				{
					down: [{ actionId: 'play_pause', options: { player: 'auto' } }],
					up: [],
				},
			],
			feedbacks: [
				{
					feedbackId: 'playback_status',
					options: { player: 'auto', status: 'Playing' },
					style: {
						bgcolor: COLOR_GREEN,
						color: COLOR_BLACK,
					},
				},
			],
		},
		...simpleButton('next', 'Next track', 'NEXT\n▶▶', 'next'),
		...simpleButton('previous', 'Previous track', '◀◀\nPREV', 'previous'),
		...simpleButton('stop', 'Stop', 'STOP', 'stop'),
		...simpleButton('play', 'Play', 'PLAY', 'play'),
		...simpleButton('pause', 'Pause', 'PAUSE', 'pause'),
		...simpleButton('seek_back', 'Seek back', `-${SEEK_STEP_S} s`, 'seek', { seconds: -SEEK_STEP_S }),
		...simpleButton('seek_forward', 'Seek forward', `+${SEEK_STEP_S} s`, 'seek', { seconds: SEEK_STEP_S }),
		...simpleButton('volume_down', 'Volume down', 'VOL -', 'change_volume', { change: -VOLUME_STEP }),
		...simpleButton('volume_up', 'Volume up', 'VOL +', 'change_volume', { change: VOLUME_STEP }),
		...coverButton(),
		...volumeDial(),
		...switchButton('shuffle', 'Shuffle', 'SHUFFLE', ['shuffle', { mode: Shuffle.TOGGLE }], ['shuffle', {}]),
		...switchButton(
			'loop',
			'Repeat (off, playlist, track)',
			'REPEAT\n$(mpris:loop)',
			['loop', { mode: Loop.NEXT_MODE }],
			['loop', { mode: Loop.PLAYLIST }],
			['loop', { mode: Loop.TRACK }],
		),
	}
}

function getPresetStructure() {
	return [
		{
			id: 'transport',
			name: 'MPRIS Transport Controls',
			definitions: ['play_pause', 'previous', 'next', 'stop', 'play', 'pause'],
		},
		{
			id: 'track',
			name: 'MPRIS Track',
			definitions: ['cover', 'countdown'],
		},
		{
			id: 'volume',
			name: 'MPRIS Volume',
			definitions: ['volume_down', 'volume_up', 'volume_dial'],
		},
		{
			id: 'playback',
			name: 'MPRIS Seek, Shuffle, Repeat',
			definitions: ['seek_back', 'seek_forward', 'shuffle', 'loop'],
		},
	]
}

export { getPresetDefinitions, getPresetStructure }
