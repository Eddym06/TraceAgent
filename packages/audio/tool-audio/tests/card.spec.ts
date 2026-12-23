import { describe, expect, it } from 'vitest'
import { audioCardMeta } from '../src/card.ts'

const metadata = { container: 'wav', sampleRate: 8000, channels: 1, durationMs: 1000, analysedMs: 1000, truncated: false }
const metrics = {
  rmsDb: -12,
  peakDb: -3,
  leadingSilenceMs: 0,
  trailingSilenceMs: 0,
  silentShare: 0,
  clipping: { runs: 1, samples: 4, spans: [] },
  dominantHz: 440,
  bands: {},
}

describe('audioCardMeta', () => {
  it('keeps the levels of an inspection', () => {
    expect(audioCardMeta(JSON.stringify({ metadata, metrics }))).toEqual({
      durationMs: 1000,
      levels: { rmsDb: -12, peakDb: -3, clippedSamples: 4, dominantHz: 440 },
    })
  })

  it('writes silence levels as null and leaves out a missing frequency', () => {
    const silent = { ...metrics, rmsDb: null, peakDb: null, clipping: 'none', dominantHz: undefined }
    expect(audioCardMeta(JSON.stringify({ metadata, metrics: silent }))).toEqual({
      durationMs: 1000,
      levels: { rmsDb: null, peakDb: null, clippedSamples: 0 },
    })
  })

  it('keeps the segments of an event list, with a tone frequency only where there is one', () => {
    const events = [
      { startMs: 0, endMs: 400, kind: 'tone', levelDb: -6, frequencyHz: 440, clipped: false },
      { startMs: 400, endMs: 1000, kind: 'silence', levelDb: -90, clipped: false },
      { kind: 7 },
      'not an event',
    ]
    expect(audioCardMeta(JSON.stringify({ metadata, events, total: 5 }))).toEqual({
      durationMs: 1000,
      segments: {
        items: [
          { startMs: 0, endMs: 400, kind: 'tone', frequencyHz: 440 },
          { startMs: 400, endMs: 1000, kind: 'silence' },
          { startMs: 0, endMs: 0, kind: 'sound' },
        ],
        total: 5,
      },
    })
    expect(audioCardMeta(JSON.stringify({ metadata, events: [] }))).toEqual({ durationMs: 1000, segments: { items: [], total: 0 } })
  })

  it('keeps a transcript and ends it at its last segment', () => {
    const transcript = {
      provider: 'local',
      language: 'es',
      text: 'hola mundo',
      truncated: true,
      segments: [{ text: 'antes' }, { startMs: 0, endMs: 900, text: 'hola' }, { startMs: 900, endMs: 1500, text: 7 }, null],
    }
    expect(audioCardMeta(JSON.stringify(transcript))).toEqual({
      durationMs: 1500,
      transcript: {
        items: [{ startMs: 0, endMs: 0, text: 'antes' }, { startMs: 0, endMs: 900, text: 'hola' }, { startMs: 900, endMs: 1500, text: '' }],
        truncated: true,
        language: 'es',
      },
    })
    expect(audioCardMeta(JSON.stringify({ provider: 'x', text: '', truncated: false, segments: [] }))).toEqual({
      durationMs: 0,
      transcript: { items: [], truncated: false },
    })
  })

  it('combines the levels, segments and transcript of a browser listen', () => {
    const listen = {
      url: 'http://127.0.0.1/tone',
      durationMs: 3000,
      inspection: { metadata, metrics },
      events: { metadata, events: [{ startMs: 0, endMs: 3000, kind: 'tone', frequencyHz: 440 }], total: 1 },
      transcript: { provider: 'local', text: '', truncated: false, segments: [] },
    }
    expect(audioCardMeta(JSON.stringify(listen))).toEqual({
      source: 'http://127.0.0.1/tone',
      durationMs: 3000,
      levels: { rmsDb: -12, peakDb: -3, clippedSamples: 4, dominantHz: 440 },
      segments: { items: [{ startMs: 0, endMs: 3000, kind: 'tone', frequencyHz: 440 }], total: 1 },
      transcript: { items: [], truncated: false },
    })
    expect(audioCardMeta(JSON.stringify({ url: 'about:blank' }))).toEqual({
      source: 'about:blank',
      durationMs: 0,
      levels: null,
      segments: null,
    })
  })

  it('returns null for text it does not know', () => {
    expect(audioCardMeta('not json')).toBeNull()
    expect(audioCardMeta('[1]')).toBeNull()
    expect(audioCardMeta(JSON.stringify({ metadata: 'x' }))).toBeNull()
    expect(audioCardMeta(JSON.stringify({ metadata: { analysedMs: 'x' } }))).toBeNull()
    expect(audioCardMeta(JSON.stringify({ metadata }))).toBeNull()
  })
})
