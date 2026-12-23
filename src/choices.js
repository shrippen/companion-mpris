/** Builds the dropdown choices for "which player" fields, shared by actions & feedbacks */
function getPlayerChoices(mpris) {
	const choices = [{ id: 'auto', label: 'Auto (last active player)' }]
	const offered = new Set()

	// Two Firefox instances are one entry: their numbers do not survive a restart
	for (const p of mpris.listPlayers()) {
		const id = mpris.playerId(p)
		if (offered.has(id)) {
			continue
		}

		offered.add(id)
		choices.push({ id, label: p.identity })
	}
	return choices
}

export { getPlayerChoices }
