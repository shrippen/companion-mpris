// Puts made-up players into a manager, as refreshPlayers would after reading D-Bus.
function addPlayer(manager, busName, status, metadata = {}, identity = busName) {
	manager.players.set(busName, { busName, identity, status, metadata })
}

export { addPlayer }
