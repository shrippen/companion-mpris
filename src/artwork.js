const FETCH_TIMEOUT_MS = 5000
const MAX_BYTES = 5 * 1024 * 1024
const KEPT_IMAGES = 10
const RETRY_MS = 30000

// The first bytes tell the format; servers and file names are often wrong about it
const FORMATS = [
	{ type: 'image/png', isFormat: (bytes) => bytes.subarray(1, 4).toString('latin1') === 'PNG' },
	{ type: 'image/jpeg', isFormat: (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 },
	{ type: 'image/webp', isFormat: (bytes) => bytes.subarray(8, 12).toString('latin1') === 'WEBP' },
]

/** Loads an image from the web (or a data: address) as the data URL Companion draws */
async function loadImage(url) {
	const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`)
	}

	const bytes = await readLimited(response)
	const format = FORMATS.find(({ isFormat }) => isFormat(bytes))
	if (!format) {
		throw new Error('not a PNG, JPEG or WebP image')
	}
	return `data:${format.type};base64,${bytes.toString('base64')}`
}

/** Reads the answer, but stops at MAX_BYTES: the address comes from the player, not from us */
async function readLimited(response) {
	const chunks = []
	let size = 0
	for await (const chunk of response.body) {
		size += chunk.length
		if (size > MAX_BYTES) {
			throw new Error('image too large')
		}
		chunks.push(chunk)
	}
	return Buffer.concat(chunks)
}

/**
 * The cover of the current track for the buttons. Loads each address once and keeps the last few,
 * so that several buttons and going back a track need no new download.
 */
class Artwork {
	#images = new Map() // address -> promise of a data URL, or of null when it cannot be shown
	#log

	constructor(log) {
		this.#log = log
	}

	/** The image as a data URL, null if there is none */
	async get(url) {
		if (!url) {
			return null
		}

		if (!this.#images.has(url)) {
			this.#images.set(url, this.#load(url))
			this.#forgetOldest()
		}
		return this.#images.get(url)
	}

	async #load(url) {
		try {
			return await loadImage(url)
		} catch (err) {
			this.#log('debug', `No cover from ${url.slice(0, 200)}: ${err.message}`)
			// The next check of the button after this loads it again
			setTimeout(() => this.#images.delete(url), RETRY_MS).unref()
			return null
		}
	}

	#forgetOldest() {
		if (this.#images.size > KEPT_IMAGES) {
			this.#images.delete(this.#images.keys().next().value)
		}
	}
}

export { Artwork }
