/** Builds the dropdown choices for "which player" fields, shared by actions & feedbacks */
function getPlayerChoices(mpris) {
	const choices = [{ id: 'auto', label: 'Auto (last active player)' }]
	for (const p of mpris.listPlayers()) {
		choices.push({ id: p.busName, label: p.identity })
	}
	return choices
}

export { getPlayerChoices }
