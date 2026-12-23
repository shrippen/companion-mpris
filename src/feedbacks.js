import { combineRgb } from '@companion-module/base'
import { getPlayerChoices } from './choices.js'
import { Loop } from './mpris.js'

const ACTIVE_STYLE = {
	bgcolor: combineRgb(0, 200, 0),
	color: combineRgb(0, 0, 0),
}

function getFeedbackDefinitions(self) {
	const playerField = {
		type: 'dropdown',
		label: 'Player',
		id: 'player',
		default: 'auto',
		choices: getPlayerChoices(self.mpris),
		allowCustom: true,
	}

	/** The player the feedback is set to, null if it is not running */
	const findPlayer = (feedback) => self.mpris.getPlayer(self.mpris.resolveBusName(feedback.options.player))

	return {
		playback_status: {
			type: 'boolean',
			name: 'Playback status',
			description: 'Change button style based on whether the player is playing/paused/stopped',
			defaultStyle: ACTIVE_STYLE,
			options: [
				playerField,
				{
					type: 'dropdown',
					label: 'When status is',
					id: 'status',
					default: 'Playing',
					choices: [
						{ id: 'Playing', label: 'Playing' },
						{ id: 'Paused', label: 'Paused' },
						{ id: 'Stopped', label: 'Stopped' },
					],
				},
			],
			callback: (feedback) => {
				const status = findPlayer(feedback)?.status ?? 'Stopped'
				return status === feedback.options.status
			},
		},
		cover: {
			type: 'advanced',
			name: 'Cover',
			description: 'Show the cover of the current track on the button',
			options: [playerField],
			affectedProperties: ['png64'],
			callback: async (feedback) => {
				const image = await self.artwork.get(findPlayer(feedback)?.artUrl)
				return image ? { png64: image } : {}
			},
		},
		shuffle: {
			type: 'boolean',
			name: 'Shuffle',
			description: 'Change button style while shuffle is on',
			defaultStyle: ACTIVE_STYLE,
			options: [playerField],
			callback: (feedback) => findPlayer(feedback)?.shuffle === true,
		},
		loop: {
			type: 'boolean',
			name: 'Repeat',
			description: 'Change button style based on what the player repeats',
			defaultStyle: ACTIVE_STYLE,
			options: [
				playerField,
				{
					type: 'dropdown',
					label: 'When it repeats',
					id: 'mode',
					default: Loop.PLAYLIST,
					choices: [
						{ id: Loop.PLAYLIST, label: 'the playlist' },
						{ id: Loop.TRACK, label: 'the track' },
						{ id: Loop.NONE, label: 'nothing' },
					],
				},
			],
			callback: (feedback) => findPlayer(feedback)?.loop === feedback.options.mode,
		},
	}
}

export { getFeedbackDefinitions }
