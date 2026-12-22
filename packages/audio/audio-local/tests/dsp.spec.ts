import { describe, expect, it } from 'vitest'
import {
  analyse, bandShares, classifyFrame, fft, findClipping, measureFrames, mixDown, nextPowerOfTwo, powerSpectrum, resample, segmentEvents,
  spectrumFacts, toDb,
} from '../src/index.ts'
import type { AnalysisSettings, Frame } from '../src/index.ts'
import { concat, mono, noise, RATE, signal, sine, voiceLike } from './signals.ts'

const SETTINGS: AnalysisSettings = {
  frameMs: 50, silenceThresholdDb: -60, clipLevel: 0.999, maxEvents: 10,
  toneShare: 0.5, noiseFlatness: 0.35, speechShare: 0.6, speechModulationDb: 3,
}

describe('basic helpers', () => {
  it('converts levels to dBFS and rounds sizes up to powers of two', () => {
    expect(toDb(1)).toBe(0)
    expect(toDb(0.5)).toBeCloseTo(-6.0206, 3)
    expect(toDb(0)).toBe(-Infinity)
    expect([1, 2, 3, 2400].map(nextPowerOfTwo)).toEqual([1, 2, 4, 4096])
  })

  it('mixes channels to mono and keeps a single channel as is', () => {
    const left = new Float32Array([1, 0])
    expect(mixDown({ sampleRate: 1, channels: [left] })).toBe(left)
    expect([...mixDown({ sampleRate: 1, channels: [left, new Float32Array([0, 1])] })]).toEqual([0.5, 0.5])
    expect(mixDown({ sampleRate: 1, channels: [] }).length).toBe(0)
  })

  it('computes a DFT', () => {
    const real = Float64Array.from([1, 0, 0, 0])
    const imag = new Float64Array(4)
    fft(real, imag)
    expect([...real]).toEqual([1, 1, 1, 1])
    const wave = Float64Array.from({ length: 8 }, (_, index) => Math.cos(2 * Math.PI * index / 8))
    const zero = new Float64Array(8)
    fft(wave, zero)
    expect(wave[1]).toBeCloseTo(4)
    expect(wave[7]).toBeCloseTo(4)
    expect(wave[2]).toBeCloseTo(0)
  })

  it('takes the spectrum of a one-sample block without a window', () => {
    expect([...powerSpectrum(Float32Array.from([0.5]), 2)]).toEqual([0.25, 0.25])
  })

  it('resamples linearly', () => {
    const samples = Float32Array.from([0, 1, 0, -1])
    expect(resample(samples, 4, 4)).toBe(samples)
    expect([...resample(samples, 4, 8)]).toEqual([0, 0.5, 1, 0.5, 0, -0.5, -1, -1])
    expect([...resample(samples, 4, 2)]).toEqual([0, 0])
  })
})

describe('spectrum facts', () => {
  it('finds the peak, its share, flatness, and the voice band', () => {
    const tone = powerSpectrum(signal(0.05, sine(440, 0.5)), 4096)
    const facts = spectrumFacts(tone, RATE / 4096)
    expect(facts.peakHz).toBeCloseTo(440, 0)
    expect(facts.peakShare).toBeGreaterThan(0.9)
    expect(facts.voiceShare).toBeGreaterThan(0.9)
    expect(facts.flatness).toBeLessThan(0.01)
  })

  it('reports nothing for an empty spectrum and keeps an edge peak whole', () => {
    expect(spectrumFacts(new Float64Array(8), 100)).toEqual({ peakShare: 0, flatness: 0, voiceShare: 0 })
    const edge = Float64Array.from([0, 0, 0, 1])
    expect(spectrumFacts(edge, 100).peakHz).toBe(300)
    const flat = Float64Array.from([1, 1, 1, 1])
    expect(spectrumFacts(flat, 100).peakHz).toBe(100)
  })

  it('splits energy into bands', () => {
    const power = new Float64Array(80)
    power[1] = 1
    power[10] = 1
    power[30] = 1
    power[70] = 1
    expect(bandShares(power, 100)).toEqual({ subBass: 0.25, lowMid: 0.25, highMid: 0.25, high: 0.25 })
    expect(bandShares(new Float64Array(4), 100)).toEqual({ subBass: 0, lowMid: 0, highMid: 0, high: 0 })
  })
})

describe('analyse', () => {
  it('measures digital silence', () => {
    const metrics = analyse(mono(new Float32Array(RATE)), SETTINGS)
    expect(metrics).toEqual({
      rmsDb: -Infinity, peakDb: -Infinity, leadingSilenceMs: 1000, trailingSilenceMs: 1000, silentShare: 1,
      clipping: { runs: 0, samples: 0, spans: [] }, bands: { subBass: 0, lowMid: 0, highMid: 0, high: 0 },
    })
  })

  it('measures an empty stream', () => {
    const metrics = analyse({ sampleRate: RATE, channels: [new Float32Array()] }, SETTINGS)
    expect(metrics).toMatchObject({ rmsDb: -Infinity, leadingSilenceMs: 0, trailingSilenceMs: 0, silentShare: 1 })
  })

  it('measures a 440 Hz sine exactly', () => {
    const metrics = analyse(mono(signal(1, sine(440, 0.5))), SETTINGS)
    expect(metrics.rmsDb).toBeCloseTo(-9.0309, 2)
    expect(metrics.peakDb).toBeCloseTo(-6.0206, 2)
    expect(metrics.dominantHz).toBeCloseTo(440, 0)
    expect(metrics.leadingSilenceMs).toBe(0)
    expect(metrics.trailingSilenceMs).toBe(0)
    expect(metrics.silentShare).toBe(0)
    expect(metrics.clipping.runs).toBe(0)
    expect(metrics.bands.lowMid).toBeGreaterThan(0.99)
  })

  it('measures leading and trailing silence around a tone', () => {
    const samples = concat(new Float32Array(RATE / 4), signal(0.5, sine(1000, 0.3)), new Float32Array(RATE / 4))
    const metrics = analyse(mono(samples), SETTINGS)
    expect(metrics.leadingSilenceMs).toBe(250)
    expect(metrics.trailingSilenceMs).toBe(250)
    expect(metrics.silentShare).toBe(0.5)
    expect(metrics.dominantHz).toBeCloseTo(1000, 0)
  })

  it('finds clipping runs on every channel', () => {
    const clipped = signal(0.01, t => Math.max(-1, Math.min(1, 2 * Math.sin(2 * Math.PI * 100 * t))))
    const metrics = analyse({ sampleRate: RATE, channels: [clipped, new Float32Array(clipped.length)] }, { ...SETTINGS, maxEvents: 1 })
    expect(metrics.peakDb).toBe(0)
    expect(metrics.clipping.runs).toBe(2)
    expect(metrics.clipping.samples).toBe(2 * Math.round(RATE / 100 / 3) + 2)
    expect(metrics.clipping.spans).toHaveLength(1)
    expect(metrics.clipping.spans[0]?.startMs).toBeCloseTo(0.8333, 3)
  })

  it('closes a clipping run at the end of the channel and sorts runs by time', () => {
    const late = Float32Array.from([0, 0, 1, 1])
    const early = Float32Array.from([1, 0, 0, 0])
    expect(findClipping({ sampleRate: 1000, channels: [late, early] }, 1, 5)).toEqual({
      runs: 2, samples: 3, spans: [{ startMs: 0, endMs: 1 }, { startMs: 2, endMs: 4 }],
    })
  })
})

function eventsOf(samples: Float32Array, settings = SETTINGS): ReturnType<typeof segmentEvents> {
  return segmentEvents(measureFrames(mono(samples), settings).frames, settings)
}

describe('events', () => {
  it('labels silence, a tone, and silence', () => {
    const events = eventsOf(concat(new Float32Array(RATE / 4), signal(0.5, sine(440, 0.5)), new Float32Array(RATE / 4)))
    expect(events.map(event => [event.kind, event.startMs, event.endMs])).toEqual([['silence', 0, 250], ['tone', 250, 750], ['silence', 750, 1000]])
    expect(events[1]?.frequencyHz).toBeCloseTo(440, 0)
    expect(events[1]?.levelDb).toBeCloseTo(-9.03, 1)
    expect(events[0]?.levelDb).toBe(-Infinity)
  })

  it('splits a melody into notes', () => {
    const events = eventsOf(concat(signal(0.3, sine(440, 0.5)), signal(0.3, sine(660, 0.5))))
    expect(events.map(event => event.kind)).toEqual(['tone', 'tone'])
    expect(events[0]?.frequencyHz).toBeCloseTo(440, 0)
    expect(events[events.length - 1]?.frequencyHz).toBeCloseTo(660, 0)
  })

  it('labels white noise and marks clipping', () => {
    const events = eventsOf(signal(0.5, noise(1)), { ...SETTINGS, clipLevel: 0.99 })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ kind: 'noise', clipped: true })
  })

  it('labels a voice-band signal with syllable-rate swings as speech, and a steady one as sound', () => {
    expect(eventsOf(signal(1, voiceLike(0.5, true))).map(event => event.kind)).toEqual(['speech'])
    expect(eventsOf(signal(1, voiceLike(0.5, false))).map(event => event.kind)).toEqual(['sound'])
  })

  it('labels other sound', () => {
    const frame: Frame = { startMs: 0, endMs: 1, levelDb: -10, rms: 0.3, peakShare: 0.1, flatness: 0.1, voiceShare: 0.1, clipped: false }
    expect(classifyFrame(frame, SETTINGS)).toBe('sound')
  })

  it('takes the median frequency of a tone', () => {
    const tone = (peakHz: number, startMs: number): Frame => ({
      startMs, endMs: startMs + 50, levelDb: -6, rms: 0.5, peakHz, peakShare: 0.9, flatness: 0, voiceShare: 1, clipped: false,
    })
    expect(segmentEvents([tone(440, 0), tone(442, 50)], SETTINGS)[0]?.frequencyHz).toBe(441)
    expect(segmentEvents([tone(440, 0), tone(445, 50), tone(441, 100)], SETTINGS)[0]?.frequencyHz).toBe(441)
    expect(segmentEvents([], SETTINGS)).toEqual([])
  })
})
