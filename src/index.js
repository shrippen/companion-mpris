import { InstanceBase, InstanceStatus } from '@companion-module/base'
import { MprisManager } from './mpris.js'
import { Artwork } from './artwork.js'
import { getActionDefinitions } from './actions.js'
import { getFeedbackDefinitions } from './feedbacks.js'
import { getPlayerChoices } from './choices.js'
import { getVariableDefinitions, computeVariableValues, computeTimeValues } from './variables.js'
import { getPresetDefinitions, getPresetStructure } from './presets.js'

// Twice a second, so that a countdown never skips a second
const TIME_TICK_MS = 500

class MprisInstance extends InstanceBase {
	async init(config) {
		this.config = config
		this.mpris = new MprisManager((level, msg) => this.log(level, msg))

		this.artwork = new Artwork((level, msg) => this.log(level, msg))

		this.mpris.on('players-changed', () => {
			// Player list / status changed: rebuild dropdown choices if needed and refresh state
			this.updateChoices()
			this.updateVariableValues()
			this.checkAllFeedbacks()
		})

		this.mpris.on('connected', () => this.updateStatus(InstanceStatus.Ok))
		this.mpris.on('disconnected', (err) => {
			this.log('error', `No connection to the D-Bus session bus: ${err.message}`)
			this.updateStatus(InstanceStatus.ConnectionFailure, err.message)
		})

		this.updateChoices()
		this.setVariableDefinitions(getVariableDefinitions())
		this.updateVariableValues()
		this.setPresetDefinitions(getPresetStructure(), getPresetDefinitions())

		this.updateStatus(InstanceStatus.Connecting)
		this.mpris.connect()
		this.timeTimer = setInterval(() => this.updateTime(), TIME_TICK_MS)
	}

	async configUpdated(config) {
		this.config = config
	}

	async destroy() {
		clearInterval(this.timeTimer)
		if (this.mpris) {
			this.mpris.destroy()
		}
	}

	getConfigFields() {
		return [
			{
				type: 'static-text',
				id: 'info',
				width: 12,
				label: 'Information',
				value:
					'This module controls MPRIS-compatible media players (Spotify, VLC, Firefox, Chrome, rhythmbox, etc.) on this Linux machine via D-Bus. No further configuration is needed - just add actions to your buttons and pick a player (or leave it on "Auto").',
			},
		]
	}

	/** Registers actions and feedbacks again only when other players are offered, not on every track */
	updateChoices() {
		const offered = JSON.stringify(getPlayerChoices(this.mpris))
		if (offered === this.offeredPlayers) return

		this.offeredPlayers = offered
		this.updateActions()
		this.updateFeedbacks()
	}

	updateActions() {
		this.setActionDefinitions(getActionDefinitions(this))
	}

	updateFeedbacks() {
		this.setFeedbackDefinitions(getFeedbackDefinitions(this))
	}

	/** Position and remaining time move on without a signal; sent only when a shown value changes */
	updateTime() {
		const values = computeTimeValues(this.mpris)
		const shown = JSON.stringify(values)
		if (shown === this.shownTime) return

		this.shownTime = shown
		this.setVariableValues(values)
	}

	updateVariableValues() {
		this.setVariableValues(computeVariableValues(this.mpris))
	}
}

const UpgradeScripts = []

export default MprisInstance
export { UpgradeScripts }
