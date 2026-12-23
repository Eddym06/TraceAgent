/**
 * The audio tap in a real Chromium page: what `audio_browser_listen` records is what the page plays.
 * One page starts a 440 Hz tone on a click; the other runs the same tone through a zero gain, so it
 * plays nothing. `audio-tap.spec.ts` covers the tap's logic without a browser.
 */

import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Page } from 'playwright-core'
import { BrowserManager } from '../src/session.ts'

let site: Server
let base = ''

/**
 * A page whose button starts a sine tone through a gain node.
 * @param gain - the gain the tone plays through; 0 makes the page silent.
 * @returns the page's HTML.
 */
function tonePage(gain: number): string {
  return `<!doctype html><title>tone</title><button id="play">Play</button><script>
document.getElementById('play').addEventListener('click', () => {
  const ctx = new AudioContext()
  const osc = ctx.createOscillator()
  osc.frequency.value = 440
  const level = ctx.createGain()
  level.gain.value = ${String(gain)}
  osc.connect(level)
  level.connect(ctx.destination)
  osc.start()
  window.started = ctx.state
})
</script>`
}

beforeAll(async () => {
  site = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(tonePage(req.url === '/silent' ? 0 : 0.5))
  })
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', () => { resolve() }))
  base = `http://127.0.0.1:${String((site.address() as { port: number }).port)}`
}, 30_000)
afterAll(async () => {
  await new Promise<void>(resolve => site.close(() => { resolve() }))
})

interface Capture {
  readonly sampleRate: number
  readonly data: string
  readonly contexts: number
  readonly running: number
  readonly media: number
}

/**
 * Click the page's button, let the tone start, then record through the tap.
 * @param page - the agent browser page.
 * @param ms - how long to record.
 * @returns the tap's capture.
 */
async function playAndCapture(page: Page, ms: number): Promise<Capture> {
  await page.click('#play')
  await page.waitForFunction('window.started !== undefined', undefined, { timeout: 10_000 })
  await page.waitForTimeout(300)
  return await page.evaluate(`window.__taAudio.capture(${String(ms)})`) as Capture
}

/**
 * Decode the tap's base64 little-endian float32 samples.
 * @param data - the base64 text.
 * @returns the samples.
 */
function samples(data: string): Float32Array {
  const bytes = Buffer.from(data, 'base64')
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
}

/**
 * Root mean square level of the samples.
 * @param values - the samples.
 * @returns the RMS level, 0 for no samples.
 */
function rms(values: Float32Array): number {
  let sum = 0
  for (const value of values) sum += value * value
  return values.length === 0 ? 0 : Math.sqrt(sum / values.length)
}

/**
 * Frequency estimated from rising zero crossings between the first and the last one.
 * @param values - the samples.
 * @param sampleRate - samples per second.
 * @returns the frequency in Hz, or 0 with fewer than two crossings.
 */
function crossingFrequency(values: Float32Array, sampleRate: number): number {
  const rising: number[] = []
  for (let index = 1; index < values.length; index++) {
    if ((values[index - 1] as number) < 0 && (values[index] as number) >= 0) rising.push(index)
  }
  if (rising.length < 2) return 0
  return (rising.length - 1) * sampleRate / ((rising.at(-1) as number) - (rising[0] as number))
}

describe('the audio tap in real Chromium', () => {
  it('records the tone a page plays after a click, at its frequency', async () => {
    const manager = new BrowserManager({ paceMs: 0 })
    try {
      const tab = await (await manager.session('tone')).tab()
      await tab.page.goto(`${base}/tone`)
      const capture = await playAndCapture(tab.page, 600)
      expect(capture.contexts).toBeGreaterThanOrEqual(1)
      expect(capture.running).toBeGreaterThanOrEqual(1)
      const values = samples(capture.data)
      expect(values.length).toBeGreaterThan(capture.sampleRate / 4)
      expect(rms(values)).toBeGreaterThan(0.1)
      expect(crossingFrequency(values, capture.sampleRate)).toBeGreaterThan(430)
      expect(crossingFrequency(values, capture.sampleRate)).toBeLessThan(450)
    } finally {
      await manager.dispose()
    }
  }, 120_000)

  it('records silence from a page whose tone goes through a zero gain', async () => {
    const manager = new BrowserManager({ paceMs: 0 })
    try {
      const tab = await (await manager.session('silent')).tab()
      await tab.page.goto(`${base}/silent`)
      const capture = await playAndCapture(tab.page, 600)
      expect(capture.running).toBeGreaterThanOrEqual(1)
      expect(rms(samples(capture.data))).toBeLessThan(1e-4)
    } finally {
      await manager.dispose()
    }
  }, 120_000)
})
