/**
 * Bounded capture of what the agent browser's active page plays, through the audio tap that `tool-browser`
 * installs in every frame of its browser context before page code runs (`window.__taAudio`). This module only
 * calls the tap, so the tool package needs no runtime import from `tool-browser`.
 * @module @eddym06/traceagent-tool-audio/listen
 */

import type { PcmAudio } from '@eddym06/traceagent-audio'

/** The part of a Playwright page this module uses. */
export interface AudioPage {
  /** The page address. */
  url(): string
  /** Whether the tab was closed. */
  isClosed(): boolean
  /** Evaluate an expression in the page and resolve with its JSON value. */
  evaluate(expression: string): Promise<unknown>
}

/** What the page's tap returns. */
interface TapCapture {
  readonly sampleRate: number
  readonly data: string
  readonly contexts: number
  readonly running: number
  readonly suspended: number
  readonly media: number
}

/** One capture: the mixed samples and what was listened to. */
export interface PageCapture {
  readonly pcm: PcmAudio
  /** Audio contexts the page created and connected to its output. */
  readonly contexts: number
  /** Of those, how many were running. */
  readonly running: number
  /** Of those, how many were suspended, usually by the autoplay policy. */
  readonly suspended: number
  /** Playing `<audio>` or `<video>` elements recorded through `captureStream()`. */
  readonly media: number
}

/**
 * Record `ms` milliseconds of the page's audio.
 * @param page - the active page.
 * @param ms - the recording length.
 * @param graceMs - time allowed beyond `ms` before the capture counts as failed.
 * @returns the capture.
 * @throws Error when the page has no tap, does not answer within `ms + graceMs`, or answers with something else.
 */
export async function capturePage(page: AudioPage, ms: number, graceMs: number): Promise<PageCapture> {
  const raw = await withDeadline(page.evaluate(`window.__taAudio ? window.__taAudio.capture(${String(ms)}) : null`), ms + graceMs)
  if (raw === null) {
    throw new Error('this page has no audio tap: it has no Web Audio support, or it was opened by a browser that does not install the tap. Reload it with browser_navigate and listen again.')
  }
  if (!isTapCapture(raw)) throw new Error('the page did not return an audio capture')
  return {
    pcm: { sampleRate: raw.sampleRate, channels: [decodeFloat32(raw.data)] },
    contexts: raw.contexts,
    running: raw.running,
    suspended: raw.suspended,
    media: raw.media,
  }
}

function isTapCapture(value: unknown): value is TapCapture {
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return typeof record.data === 'string' && ['sampleRate', 'contexts', 'running', 'suspended', 'media'].every(key => typeof record[key] === 'number')
}

/**
 * Base64 little-endian float32 samples to a `Float32Array`.
 * @param data - the base64 text.
 * @returns the samples.
 */
export function decodeFloat32(data: string): Float32Array {
  const bytes = Buffer.from(data, 'base64')
  const out = new Float32Array(Math.floor(bytes.length / 4))
  for (let index = 0; index < out.length; index++) out[index] = bytes.readFloatLE(index * 4)
  return out
}

async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`the page did not finish the audio capture within ${String(ms)} ms`))
    }, ms)
  })
  try {
    return await Promise.race([promise, deadline])
  } finally {
    clearTimeout(timer)
  }
}
