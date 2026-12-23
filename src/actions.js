import { getPlayerChoices } from './choices.js'
import { Command, Loop, Shuffle } from './mpris.js'

const SEEK_LIMIT_S = 3600

function getActionDefinitions(self) {
	const playerField = {
		type: 'dropdown',
		label: 'Player',
		id: 'player',
		default: 'auto',
		choices: getPlayerChoices(self.mpris),
		allowCustom: true,
	}

	/** An action that sends one command; valueField is the input that holds the command's value */
	const wrap = (command, label, valueField) => ({
		name: label,
		options: valueField ? [playerField, valueField] : [playerField],
		callback: async (action) => {
			try {
				await self.mpris.sendCommand(action.options.player, command, action.options[valueField?.id])
			} catch (err) {
				self.log('warn', `MPRIS ${label} failed: ${err.message}`)
			}
		},
	})

	return {
		play_pause: wrap(Command.PLAY_PAUSE, 'Play/Pause'),
		play: wrap(Command.PLAY, 'Play'),
		pause: wrap(Command.PAUSE, 'Pause'),
		stop: wrap(Command.STOP, 'Stop'),
		next: wrap(Command.NEXT, 'Next track'),
		previous: wrap(Command.PREVIOUS, 'Previous track'),
		seek: wrap(Command.SEEK, 'Seek', {
			type: 'number',
			label: 'Seconds (negative = back)',
			id: 'seconds',
			default: 10,
			min: -SEEK_LIMIT_S,
			max: SEEK_LIMIT_S,
		}),
		set_volume: wrap(Command.SET_VOLUME, 'Set volume', {
			type: 'number',
			label: 'Volume (%)',
			id: 'volume',
			default: 50,
			min: 0,
			max: 100,
			range: true,
		}),
		change_volume: wrap(Command.CHANGE_VOLUME, 'Change volume', {
			type: 'number',
			label: 'Change (percentage points, negative = quieter)',
			id: 'change',
			default: 5,
			min: -100,
			max: 100,
		}),
		shuffle: wrap(Command.SHUFFLE, 'Shuffle', {
			type: 'dropdown',
			label: 'Shuffle',
			id: 'mode',
			default: Shuffle.TOGGLE,
			choices: [
				{ id: Shuffle.TOGGLE, label: 'Toggle' },
				{ id: Shuffle.ON, label: 'On' },
				{ id: Shuffle.OFF, label: 'Off' },
			],
		}),
		loop: wrap(Command.LOOP, 'Repeat', {
			type: 'dropdown',
			label: 'Repeat',
			id: 'mode',
			default: Loop.NEXT_MODE,
			choices: [
				{ id: Loop.NEXT_MODE, label: 'Next mode (off, playlist, track)' },
				{ id: Loop.NONE, label: 'Off' },
				{ id: Loop.PLAYLIST, label: 'Playlist' },
				{ id: Loop.TRACK, label: 'Track' },
			],
		}),
	}
}

export { getActionDefinitions }
