// Puts made-up players into a manager, as refreshPlayers would after reading D-Bus.
function addPlayer(manager, busName, status, metadata = {}, identity = busName) {
	manager.players.set(busName, { busName, identity, status, metadata, length: null, artUrl: null, volume: null, shuffle: null, loop: null })
	manager.updateActivePlayer()
}

/** The player reports a new playback status */
function setStatus(manager, busName, status) {
	manager.players.get(busName).status = status
	manager.updateActivePlayer()
}

export { addPlayer, setStatus }
