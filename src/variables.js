function getVariableDefinitions() {
	return {
		player_name: { name: 'Active player name' },
		playback_status: { name: 'Playback status' },
		track_title: { name: 'Track title' },
		track_artist: { name: 'Track artist' },
		track_album: { name: 'Track album' },
		track_position: { name: 'Track position (m:ss)' },
		track_length: { name: 'Track length (m:ss)' },
		track_remaining: { name: 'Track time remaining (m:ss)' },
		track_position_s: { name: 'Track position in seconds' },
		track_length_s: { name: 'Track length in seconds' },
		track_remaining_s: { name: 'Track time remaining in seconds' },
		track_progress: { name: 'Track progress in percent' },
		volume: { name: 'Volume in percent' },
		shuffle: { name: 'Shuffle (On / Off)' },
		loop: { name: 'Repeat (None / Playlist / Track)' },
	}
}

/** Empty for a player without shuffle */
function shuffleText(shuffle) {
	if (shuffle === null) {
		return ''
	}

	return shuffle ? 'On' : 'Off'
}

/** 65 -> "1:05", 3725 -> "1:02:05" */
function clockText(seconds) {
	const pad = (n) => String(n).padStart(2, '0')
	const hours = Math.floor(seconds / 3600)
	const minutes = Math.floor(seconds / 60) % 60
	const rest = pad(seconds % 60)
	return hours > 0 ? `${hours}:${pad(minutes)}:${rest}` : `${minutes}:${rest}`
}

/** The variables that move while a track plays; empty where the player does not tell */
function computeTimeValues(mpris) {
	const { position, length } = mpris.getTime(mpris.resolveBusName('auto'))

	// Whole seconds first, all rounded down: position and remaining add up to the length and end at 0
	const whole = {
		position: position === null ? null : Math.floor(position),
		length: length === null ? null : Math.floor(length),
	}
	const isComplete = position !== null && length !== null
	whole.remaining = isComplete ? Math.max(0, whole.length - whole.position) : null

	const values = { track_progress: isComplete ? Math.floor((position / length) * 100) : '' }
	for (const [name, seconds] of Object.entries(whole)) {
		values[`track_${name}`] = seconds === null ? '' : clockText(seconds)
		values[`track_${name}_s`] = seconds ?? ''
	}
	return values
}

/** Computes the variable values from the current "auto"-resolved player */
function computeVariableValues(mpris) {
	const busName = mpris.resolveBusName('auto')
	const player = busName ? mpris.getPlayer(busName) : null

	if (!player) {
		return {
			player_name: '',
			playback_status: 'Stopped',
			track_title: '',
			track_artist: '',
			track_album: '',
			volume: '',
			shuffle: '',
			loop: '',
			...computeTimeValues(mpris),
		}
	}

	const artist = Array.isArray(player.metadata['xesam:artist'])
		? player.metadata['xesam:artist'].join(', ')
		: player.metadata['xesam:artist'] || ''

	return {
		player_name: player.identity,
		playback_status: player.status,
		track_title: player.metadata['xesam:title'] || '',
		track_artist: artist,
		track_album: player.metadata['xesam:album'] || '',
		volume: player.volume ?? '',
		shuffle: shuffleText(player.shuffle),
		loop: player.loop ?? '',
		...computeTimeValues(mpris),
	}
}

export { getVariableDefinitions, computeVariableValues, computeTimeValues }
