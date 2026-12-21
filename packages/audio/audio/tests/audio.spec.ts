import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import AudioRuntime, { AudioError, capTranscript, encodeWav16 } from '../src/index.ts'
import type { AudioAnalysisProvider, AudioAnalysisSpec, AudioSource, AudioTranscriptionProvider, Transcript } from '../src/index.ts'

const SOURCE: AudioSource = { kind: 'bytes', bytes: new Uint8Array([1]), name: 'a.wav' }
const SPEC: AudioAnalysisSpec = { maxDurationMs: 1000, silenceThresholdDb: -60, clipLevel: 0.999, frameMs: 50, maxEvents: 10 }

function analysis(id: string, usable = true): AudioAnalysisProvider {
  return {
    id,
    available: () => usable,
    inspect: () => Promise.resolve({
      metadata: { container: id, sampleRate: 1, channels: 1, durationMs: 0, analysedMs: 0, truncated: false },
      metrics: {
        rmsDb: 0, peakDb: 0, leadingSilenceMs: 0, trailingSilenceMs: 0, silentShare: 0,
        clipping: { runs: 0, samples: 0, spans: [] }, bands: { subBass: 0, lowMid: 0, highMid: 0, high: 0 },
      },
    }),
    detectEvents: () => Promise.resolve({
      metadata: { container: id, sampleRate: 1, channels: 1, durationMs: 0, analysedMs: 0, truncated: false },
      events: [],
      total: 0,
    }),
  }
}

function transcription(id: string, text: string, usable = true): AudioTranscriptionProvider {
  return {
    id,
    available: () => usable,
    transcribe: () => Promise.resolve({ provider: id, segments: [{ startMs: 0, endMs: 1, text }], text, truncated: false }),
  }
}

async function runtime(config: ConstructorParameters<typeof AudioRuntime>[1] = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(AudioRuntime, config)
  return ctx
}

describe('ctx.audio selection', () => {
  it('uses the single usable provider and ignores unusable ones', async () => {
    const ctx = await runtime()
    ctx.audio.registerAnalysisProvider(analysis('a'))
    ctx.audio.registerAnalysisProvider(analysis('b', false))
    expect((await ctx.audio.inspect(SOURCE, SPEC)).metadata.container).toBe('a')
    expect((await ctx.audio.detectEvents(SOURCE, SPEC)).metadata.container).toBe('a')
  })

  it('refuses a duplicate id and frees the id when disposed', async () => {
    const ctx = await runtime()
    const dispose = ctx.audio.registerAnalysisProvider(analysis('a'))
    expect(() => ctx.audio.registerAnalysisProvider(analysis('a'))).toThrow(expect.objectContaining({ code: 'AUDIO_DUPLICATE_PROVIDER' }))
    dispose()
    await Promise.resolve()
    expect(() => ctx.audio.registerAnalysisProvider(analysis('a'))).not.toThrow()
  })

  it('reports no provider, an ambiguous choice, and a configured one that is missing or unusable', async () => {
    const empty = await runtime()
    await expect(empty.audio.inspect(SOURCE, SPEC)).rejects.toMatchObject({ code: 'AUDIO_PROVIDER_UNAVAILABLE' })
    empty.audio.registerAnalysisProvider(analysis('a'))
    empty.audio.registerAnalysisProvider(analysis('b'))
    await expect(empty.audio.inspect(SOURCE, SPEC)).rejects.toMatchObject({ code: 'AUDIO_PROVIDER_AMBIGUOUS' })
    await expect(empty.audio.inspect(SOURCE, SPEC)).rejects.toThrow(/\(a, b\)/)

    const pinned = await runtime({ analysisProvider: 'b' })
    await expect(pinned.audio.inspect(SOURCE, SPEC)).rejects.toMatchObject({ code: 'AUDIO_PROVIDER_CONFIGURED_MISSING' })
    pinned.audio.registerAnalysisProvider(analysis('a'))
    pinned.audio.registerAnalysisProvider(analysis('b', false))
    await expect(pinned.audio.inspect(SOURCE, SPEC)).rejects.toMatchObject({ code: 'AUDIO_PROVIDER_CONFIGURED_UNAVAILABLE' })

    const chosen = await runtime({ analysisProvider: 'b' })
    chosen.audio.registerAnalysisProvider(analysis('a'))
    chosen.audio.registerAnalysisProvider(analysis('b'))
    expect((await chosen.audio.inspect(SOURCE, SPEC)).metadata.container).toBe('b')
  })

  it('selects a transcription provider, caps its text, and says whether one can run', async () => {
    const ctx = await runtime({ transcriptionProvider: 'remote' })
    expect(ctx.audio.canTranscribe()).toBe(false)
    ctx.audio.registerTranscriptionProvider(transcription('local', 'nope'))
    ctx.audio.registerTranscriptionProvider(transcription('remote', 'hello world'))
    expect(ctx.audio.canTranscribe()).toBe(true)
    const transcript = await ctx.audio.transcribe(SOURCE, { maxDurationMs: 1000, maxTranscriptChars: 5 })
    expect(transcript).toMatchObject({ provider: 'remote', text: 'hello', truncated: true })
  })
})

describe('capTranscript', () => {
  const transcript: Transcript = {
    provider: 'p',
    segments: [{ startMs: 0, endMs: 1, text: 'one' }, { startMs: 1, endMs: 2, text: 'two' }, { startMs: 2, endMs: 3, text: 'three' }],
    text: 'one two three',
    truncated: false,
  }

  it('keeps a transcript that fits', () => {
    expect(capTranscript(transcript, 13)).toBe(transcript)
  })

  it('cuts the text and the segments after the cut', () => {
    expect(capTranscript(transcript, 6)).toEqual({
      provider: 'p',
      segments: [{ startMs: 0, endMs: 1, text: 'one' }, { startMs: 1, endMs: 2, text: 'tw' }],
      text: 'one tw',
      truncated: true,
    })
    expect(capTranscript(transcript, 4).segments).toEqual([{ startMs: 0, endMs: 1, text: 'one' }])
  })

  it('is an AudioError with a code', () => {
    const error = new AudioError('x', 'AUDIO_ABORTED')
    expect(error).toBeInstanceOf(Error)
    expect(error.code).toBe('AUDIO_ABORTED')
  })
})

describe('encodeWav16', () => {
  it('writes a RIFF header and limited 16-bit samples', () => {
    const bytes = encodeWav16({ sampleRate: 8000, channels: [Float32Array.from([0, 2, -2, 0.5])] })
    const view = new DataView(bytes.buffer)
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('RIFF')
    expect(new TextDecoder().decode(bytes.subarray(36, 40))).toBe('data')
    expect(view.getUint32(24, true)).toBe(8000)
    expect([0, 1, 2, 3].map(index => view.getInt16(44 + index * 2, true))).toEqual([0, 32767, -32768, 16384])
    expect(encodeWav16({ sampleRate: 8000, channels: [] })).toHaveLength(44)
  })
})
