import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { withWebFixture } from './web-test-helpers.mjs'

const fixtureDir = fileURLToPath(new URL('./fixtures/lottie', import.meta.url))
// Opens the fixture once every Lottie has settled, with the clock paused and the event log cleared.
async function open(newPage, url, options) {
  let page = await newPage()
  if (options) {
    const browser = page.context().browser()
    await page.close()
    page = await browser.newPage(options)
  }
  await page.clock.install()
  await page.goto(url)
  await page.waitForFunction(() => events.filter(([, name]) => name === 'ready' || name === 'error').length === 10)
  assert.deepEqual(await page.evaluate(() => events.filter(([, name]) => name === 'error')), [
    ['missing', 'error', 'Not a compiled Lottie program'],
  ])
  await page.waitForFunction(() => document.querySelector('canvas.heart').width === 160 * devicePixelRatio)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)
  await page.evaluate(() => (events.length = 0))
  return page
}

const count = (page, id, name) =>
  page.evaluate(([id, name]) => events.filter((event) => event[0] === id && event[1] === name).length, [id, name])
const framesOf = (page, id) =>
  page.evaluate((id) => events.filter((event) => event[0] === id && event[1] === 'frame').map((event) => event[2].currentFrame), id)
const state = (page, id) => page.evaluate((id) => app[id].state, id)

async function verify(newPage, url) {
  const page = await open(newPage, url)

  // lottieRef={this.heart} holds the handle, which is the canvas itself.
  assert.equal(await page.evaluate(() => app.heart.playSegments === document.querySelector('canvas.heart').playSegments), true)

  // seek stops playback, like goToAndStop.
  assert.equal(await state(page, 'loader'), 'playing')
  await page.evaluate(() => app.loader.seek(10))
  await page.clock.runFor(500)
  assert.deepEqual([await state(page, 'loader'), await framesOf(page, 'loader'), await count(page, 'loader', 'pause')], ['paused', [10], 1])
  await page.evaluate(() => app.heart.seek('burst'))
  await page.evaluate(() => app.check.seek({ seconds: 1 }))
  assert.deepEqual([await framesOf(page, 'heart'), await framesOf(page, 'check')], [[12], [30]])

  // The demo's like button: one segment, one complete.
  await page.evaluate(() => (events.length = 0))
  await page.click('.heart-row')
  assert.deepEqual(await page.evaluate(() => [app.heart.state, app.heart.playableFrames, app.heart.playableDuration]), ['playing', 36, 1.2])
  await page.clock.runFor(1100)
  assert.equal(await count(page, 'heart', 'complete'), 0)
  await page.clock.runFor(1200)
  assert.deepEqual(
    [await count(page, 'heart', 'complete'), (await framesOf(page, 'heart')).at(-1), await state(page, 'heart')],
    [1, 47, 'completed'],
  )
  // seek counts from the start of the current segment.
  await page.evaluate(() => app.heart.seek(5))
  assert.equal((await framesOf(page, 'heart')).at(-1), 17)

  await page.evaluate(() =>
    app.heart.playSegments([
      [0, 12],
      [12, 48],
    ]),
  )
  await page.clock.runFor(1700)
  assert.deepEqual([await count(page, 'heart', 'complete'), await count(page, 'heart', 'marker')], [2, 1])

  await page.click('.check-row')
  await page.clock.runFor(1600)
  assert.equal(await page.textContent('.status'), 'Saved')

  // loop={2} repeats twice after the first play, as in lottie-web: two loopCompleted, then complete.
  const loops = () => Promise.all([count(page, 'counted', 'loopCompleted'), count(page, 'counted', 'complete')])
  await page.evaluate(() => app.counted.play())
  await page.clock.runFor(5900)
  assert.deepEqual(await loops(), [2, 0])
  await page.clock.runFor(300)
  assert.deepEqual(await loops(), [2, 1])

  // speed={2} plays 45 frames at 30 fps in 0.75 s.
  await page.evaluate(() => app.fast.play())
  await page.clock.runFor(700)
  assert.equal(await count(page, 'fast', 'complete'), 0)
  await page.clock.runFor(100)
  assert.equal(await count(page, 'fast', 'complete'), 1)

  // direction="reverse" starts on the last frame and ends on the first.
  await page.evaluate(() => app.reverse.play())
  await page.clock.runFor(1600)
  const reverse = await framesOf(page, 'reverse')
  assert.ok(
    reverse.every((frame, i) => i === 0 || frame < reverse[i - 1]),
    `reverse frames: ${reverse}`,
  )
  assert.deepEqual([reverse.at(-1), await count(page, 'reverse', 'complete')], [0, 1])

  // The handle's setters and stop.
  await page.evaluate(() => (events.length = 0))
  await page.evaluate(() => app.fast.play())
  await page.clock.runFor(200)
  await page.evaluate(() => app.fast.stop())
  const stopped = await framesOf(page, 'fast')
  await page.clock.runFor(300)
  assert.deepEqual(
    [await state(page, 'fast'), stopped.at(-1), await count(page, 'fast', 'stop'), await framesOf(page, 'fast')],
    ['stopped', 0, 1, stopped],
  )

  await page.evaluate(() => {
    app.heart.setSpeed(3)
    app.heart.playSegments([0, 48])
  })
  await page.clock.runFor(480)
  assert.equal(await count(page, 'heart', 'complete'), 0)
  await page.clock.runFor(100)
  assert.equal(await count(page, 'heart', 'complete'), 1)

  await page.evaluate(() => (events.length = 0))
  await page.evaluate(() => {
    app.heart.setSpeed(1)
    app.heart.setDirection('reverse')
    app.heart.playSegments([12, 48])
  })
  await page.clock.runFor(1300)
  const backwards = await framesOf(page, 'heart')
  // It starts on 47, where the last play ended, so the frame events run 46 down to 12.
  assert.deepEqual([backwards[0], backwards.at(-1), await count(page, 'heart', 'complete')], [46, 12, 1])
  assert.ok(
    backwards.every((frame, i) => i === 0 || frame < backwards[i - 1]),
    `heart frames: ${backwards}`,
  )

  await page.evaluate(() => (events.length = 0))
  await page.evaluate(() => {
    app.counted.setLoop(1)
    app.counted.play()
  })
  await page.clock.runFor(3900)
  assert.deepEqual(await loops(), [1, 0])
  await page.clock.runFor(300)
  assert.deepEqual(await loops(), [1, 1])

  // A prop changed after mount: speed={this.reactiveSpeed}.
  await page.evaluate(() => {
    app.reactiveSpeed = 3
    app.reactive.play()
  })
  await page.clock.runFor(450)
  assert.equal(await count(page, 'reactive', 'complete'), 0)
  await page.clock.runFor(100)
  assert.equal(await count(page, 'reactive', 'complete'), 1)

  // A subscription that pauses stops the frames, not only the state.
  await page.evaluate(() => app.pausing.play())
  await page.clock.runFor(1000)
  const paused = await framesOf(page, 'pausing')
  await page.clock.runFor(500)
  assert.deepEqual([await state(page, 'pausing'), paused.at(-1), await framesOf(page, 'pausing')], ['paused', 5, paused])
  await page.close()

  // A device at 2x under reduced motion: autoplay holds and the backing store doubles.
  const still = await open(newPage, url, { deviceScaleFactor: 2, reducedMotion: 'reduce' })
  await still.clock.runFor(500)
  assert.deepEqual([await state(still, 'loader'), await count(still, 'loader', 'play')], ['stopped', 0])
  assert.equal(await still.evaluate(() => document.querySelector('canvas.heart').width), 320)
  // An unsized canvas fills its 100px box at the composition's aspect ratio and stays at 2x.
  const unsized = () =>
    still.evaluate(() => ['clientWidth', 'clientHeight', 'width', 'height'].map((key) => document.querySelector('canvas.unsized')[key]))
  await still.waitForFunction(() => document.querySelector('canvas.unsized').width === 200)
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.deepEqual(await unsized(), [100, 100, 200, 200])
  await still.evaluate(() => app.loader.play())
  assert.equal(await state(still, 'loader'), 'playing')
  await still.close()
}

await withWebFixture(
  'lottie',
  async ({ start, page, build }) => {
    const server = await start()
    await verify(page, server.url)
    const outDir = await build(fileURLToPath(new URL('../dist', import.meta.url)))
    const production = await preview({ configFile: false, root: fixtureDir, build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
    try {
      await verify(page, production.resolvedUrls.local[0])
    } finally {
      await new Promise((resolve, reject) => production.httpServer.close((error) => (error ? reject(error) : resolve())))
    }
    console.log(
      'DOM Lottie: lottieRef, 1x and 2x backing stores, seek, segments, complete, loop count, speed, reverse, handle setters, prop changes and reduced motion passed in development and production',
    )
  },
  { fixtureDir },
)
