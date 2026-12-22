import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MprisManager } from '../src/mpris.js'
import { FakeMprisManager } from '../demo/fakeMpris.js'

// Methods only the demo has.
const DEMO_ONLY = ['constructor', 'setTrack']

// demo/patch.js copies these onto MprisManager: a renamed method would stay unpatched.
// patch.js is not imported, it changes the prototype.
test('every method the demo replaces exists in the player block', () => {
	const replaced = Object.getOwnPropertyNames(FakeMprisManager.prototype).filter((name) => !DEMO_ONLY.includes(name))
	const missing = replaced.filter((name) => !Object.hasOwn(MprisManager.prototype, name))

	assert.deepEqual(missing, [])
})
