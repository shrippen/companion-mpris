import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { Artwork } from '../src/artwork.js'
import { getFeedbackDefinitions } from '../src/feedbacks.js'
import { MprisManager } from '../src/mpris.js'
import { FakeBus, settle } from './fakeBus.js'
import { addPlayer } from './helpers.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const PNG = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')
const WEBP = Buffer.from('RIFF\x04\0\0\0WEBPVP8 ', 'latin1')
const TOO_LARGE = 6 * 1024 * 1024

/** A web server on this machine that answers with this body; counts the requests */
async function serve(t, body, status = 200) {
	const seen = { requests: 0 }
	const server = http.createServer((_request, response) => {
		seen.requests++
		response.writeHead(status, { 'content-type': 'text/plain' }).end(body)
	})
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
	t.after(() => server.close())
	return { seen, url: `http://127.0.0.1:${server.address().port}/cover` }
}

const quiet = () => new Artwork(() => {})

test('the format comes from the image, not from the server', async (t) => {
	const jpeg = await serve(t, JPEG)
	const png = await serve(t, PNG)
	const webp = await serve(t, WEBP)

	assert.equal(await quiet().get(jpeg.url), `data:image/jpeg;base64,${JPEG.toString('base64')}`)
	assert.equal(await quiet().get(png.url), `data:image/png;base64,${PNG.toString('base64')}`)
	assert.equal(await quiet().get(webp.url), `data:image/webp;base64,${WEBP.toString('base64')}`)
})

test('several buttons load a cover once', async (t) => {
	const { seen, url } = await serve(t, JPEG)
	const artwork = quiet()

	await Promise.all([artwork.get(url), artwork.get(url)])
	await artwork.get(url)

	assert.equal(seen.requests, 1)
})

test('a cover that failed is tried again later, not at once', async (t) => {
	const { seen, url } = await serve(t, JPEG, 503)
	const retries = []
	t.mock.method(globalThis, 'setTimeout', (retry) => {
		retries.push(retry)
		return { unref() {} }
	})
	const artwork = quiet()

	await artwork.get(url)
	await artwork.get(url)
	assert.equal(seen.requests, 1)

	retries.at(-1)()
	await artwork.get(url)
	assert.equal(seen.requests, 2)
})

test('what is no image, missing, too large or a file gives no cover and no error', async (t) => {
	const page = await serve(t, '<html>')
	const missing = await serve(t, JPEG, 404)
	const large = await serve(t, Buffer.concat([JPEG, Buffer.alloc(TOO_LARGE)]))

	for (const url of [page.url, missing.url, large.url, 'file:///etc/hostname', 'nonsense', null]) {
		assert.equal(await quiet().get(url), null)
	}
})

test('the button shows the cover of its player, and stays as it is without one', async () => {
	const manager = new MprisManager()
	addPlayer(manager, 'spotify', 'Playing')
	addPlayer(manager, 'vlc', 'Paused')
	manager.getPlayer('spotify').artUrl = `data:image/jpeg;base64,${JPEG.toString('base64')}`
	const { cover } = getFeedbackDefinitions({ mpris: manager, artwork: quiet() })

	assert.deepEqual(await cover.callback({ options: { player: 'auto' } }), {
		png64: `data:image/jpeg;base64,${JPEG.toString('base64')}`,
	})
	assert.deepEqual(await cover.callback({ options: { player: 'vlc' } }), {})
	assert.deepEqual(await cover.callback({ options: { player: 'gone' } }), {})
})

test('the address of the cover comes from the player', async (t) => {
	t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
	const spotify = 'org.mpris.MediaPlayer2.spotify'
	const Metadata = { 'mpris:artUrl': { value: 'https://example.org/cover' } }
	const manager = new MprisManager()
	manager.openBus = () => new FakeBus({ [spotify]: { PlaybackStatus: 'Playing', Metadata } })
	manager.connect()
	await settle()

	assert.equal(manager.getPlayer(spotify).artUrl, 'https://example.org/cover')
})
