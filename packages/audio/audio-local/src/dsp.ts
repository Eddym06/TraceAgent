/**
 * Signal analysis over decoded samples: levels, silence, clipping, a Hann-windowed power spectrum per frame, the
 * dominant frequency, band energy shares, and the frame classifier behind event segments. Pure functions; no I/O.
 * @module @eddym06/traceagent-audio-local/dsp
 */

import type { AudioBands, AudioClipping, AudioEvent, AudioEventKind, AudioMetrics, AudioSpan, PcmAudio } from '@eddym06/traceagent-audio'

/** Analysis thresholds the provider resolves from the consumer's spec and its own `Config`. */
export interface AnalysisSettings {
  /** Frame length in milliseconds. */
  readonly frameMs: number
  /** RMS level in dBFS under which a frame is silent. */
  readonly silenceThresholdDb: number
  /** Linear level at which a sample counts as clipped. */
  readonly clipLevel: number
  /** Most clipping spans or events listed. */
  readonly maxEvents: number
  /** Share of a frame's power within two bins of its peak at which the frame is a tone. */
  readonly toneShare: number
  /** Spectral flatness (geometric over arithmetic mean of power) at which a frame is noise. */
  readonly noiseFlatness: number
  /** Share of power in the 300–3400 Hz band at which a frame may be speech. */
  readonly speechShare: number
  /** Standard deviation of frame levels, in dB, that a run of voice-band frames needs to count as speech. */
  readonly speechModulationDb: number
}

/** Measurements of one frame. */
export interface Frame extends AudioSpan {
  /** RMS level in dBFS. */
  readonly levelDb: number
  /** Linear RMS value. */
  readonly rms: number
  /** Interpolated frequency of the strongest bin above 20 Hz, in hertz; absent when the frame has no power. */
  readonly peakHz?: number
  /** Share of power within two bins of the peak. */
  readonly peakShare: number
  /** Spectral flatness over the bins above 20 Hz. */
  readonly flatness: number
  /** Share of power between 300 and 3400 Hz. */
  readonly voiceShare: number
  /** True when any sample in the frame, on any channel, is clipped. */
  readonly clipped: boolean
}

/**
 * Decibels relative to full scale of a linear level.
 * @param value - linear level.
 * @returns dBFS, `-Infinity` for zero.
 */
export function toDb(value: number): number {
  return value > 0 ? 20 * Math.log10(value) : -Infinity
}

/**
 * Average the channels into one.
 * @param pcm - the samples.
 * @returns the mono samples.
 */
export function mixDown(pcm: PcmAudio): Float32Array {
  const [first] = pcm.channels
  if (first === undefined) return new Float32Array()
  if (pcm.channels.length === 1) return first
  const mono = new Float32Array(first.length)
  for (const channel of pcm.channels) {
    for (let index = 0; index < mono.length; index++) {
      mono[index] = (mono[index] as number) + (channel[index] as number) / pcm.channels.length
    }
  }
  return mono
}

/**
 * Smallest power of two at least `value`.
 * @param value - a positive count.
 * @returns the power of two.
 */
export function nextPowerOfTwo(value: number): number {
  let size = 1
  while (size < value) size *= 2
  return size
}

/**
 * In-place iterative radix-2 FFT.
 * @param real - real parts; length a power of two.
 * @param imag - imaginary parts; same length.
 */
export function fft(real: Float64Array, imag: Float64Array): void {
  const size = real.length
  for (let index = 1, reversed = 0; index < size; index++) {
    let bit = size >> 1
    for (; (reversed & bit) !== 0; bit >>= 1) reversed ^= bit
    reversed ^= bit
    if (index < reversed) {
      [real[index], real[reversed]] = [real[reversed] as number, real[index] as number]
      ;[imag[index], imag[reversed]] = [imag[reversed] as number, imag[index] as number]
    }
  }
  for (let length = 2; length <= size; length *= 2) {
    const angle = -2 * Math.PI / length
    for (let start = 0; start < size; start += length) {
      for (let step = 0; step < length / 2; step++) {
        const cos = Math.cos(angle * step)
        const sin = Math.sin(angle * step)
        const a = start + step
        const b = a + length / 2
        const re = (real[b] as number) * cos - (imag[b] as number) * sin
        const im = (real[b] as number) * sin + (imag[b] as number) * cos
        real[b] = (real[a] as number) - re
        imag[b] = (imag[a] as number) - im
        real[a] = (real[a] as number) + re
        imag[a] = (imag[a] as number) + im
      }
    }
  }
}

/**
 * Hann-windowed power spectrum of one block, zero-padded to `size`.
 * @param samples - the block.
 * @param size - FFT size, a power of two at least the block length.
 * @returns power per bin from 0 Hz to the Nyquist frequency (`size / 2 + 1` bins).
 */
export function powerSpectrum(samples: Float32Array, size: number): Float64Array {
  const real = new Float64Array(size)
  const imag = new Float64Array(size)
  const count = samples.length
  for (let index = 0; index < count; index++) {
    const window = count === 1 ? 1 : 0.5 - 0.5 * Math.cos(2 * Math.PI * index / (count - 1))
    real[index] = (samples[index] as number) * window
  }
  fft(real, imag)
  const power = new Float64Array(size / 2 + 1)
  for (let bin = 0; bin < power.length; bin++) power[bin] = (real[bin] as number) ** 2 + (imag[bin] as number) ** 2
  return power
}

/** Facts read from one power spectrum. */
export interface SpectrumFacts {
  readonly peakHz?: number
  readonly peakShare: number
  readonly flatness: number
  readonly voiceShare: number
}

/**
 * Peak, flatness, and voice-band share of one power spectrum, over the bins above 20 Hz.
 * @param power - power per bin.
 * @param binHz - width of one bin in hertz.
 * @returns the spectrum facts.
 */
export function spectrumFacts(power: Float64Array, binHz: number): SpectrumFacts {
  const first = Math.max(1, Math.ceil(20 / binHz))
  let total = 0
  let voice = 0
  let logSum = 0
  let peak = -1
  let counted = 0
  for (let bin = first; bin < power.length; bin++) {
    const value = power[bin] as number
    const hz = bin * binHz
    total += value
    if (hz >= 300 && hz <= 3400) voice += value
    logSum += Math.log(value + 1e-20)
    counted++
    if (peak < 0 || value > (power[peak] as number)) peak = bin
  }
  if (total <= 0 || peak < 0) return { peakShare: 0, flatness: 0, voiceShare: 0 }
  let near = 0
  for (let bin = Math.max(first, peak - 2); bin <= Math.min(power.length - 1, peak + 2); bin++) near += power[bin] as number
  return {
    peakHz: interpolatePeak(power, peak) * binHz,
    peakShare: near / total,
    flatness: Math.exp(logSum / counted) / (total / counted),
    voiceShare: voice / total,
  }
}

/** Parabolic interpolation of a peak bin over log power; returns a fractional bin index. */
function interpolatePeak(power: Float64Array, peak: number): number {
  if (peak <= 0 || peak >= power.length - 1) return peak
  const left = Math.log((power[peak - 1] as number) + 1e-20)
  const centre = Math.log((power[peak] as number) + 1e-20)
  const right = Math.log((power[peak + 1] as number) + 1e-20)
  const denominator = left - 2 * centre + right
  return denominator === 0 ? peak : peak + 0.5 * (left - right) / denominator
}

/**
 * Measure every frame of the audio.
 * @param pcm - the samples.
 * @param settings - frame length and thresholds.
 * @returns the frames and the summed power spectrum of the non-silent frames, with its bin width.
 */
export function measureFrames(pcm: PcmAudio, settings: AnalysisSettings): { frames: Frame[]; spectrum: Float64Array; binHz: number } {
  const mono = mixDown(pcm)
  const frameLength = Math.max(1, Math.round(pcm.sampleRate * settings.frameMs / 1000))
  const size = nextPowerOfTwo(frameLength)
  const binHz = pcm.sampleRate / size
  const spectrum = new Float64Array(size / 2 + 1)
  const frames: Frame[] = []
  for (let start = 0; start < mono.length; start += frameLength) {
    const end = Math.min(mono.length, start + frameLength)
    const block = mono.subarray(start, end)
    let squares = 0
    for (const value of block) squares += value * value
    const rms = Math.sqrt(squares / block.length)
    const levelDb = toDb(rms)
    const power = powerSpectrum(block, size)
    const facts = spectrumFacts(power, binHz)
    if (levelDb >= settings.silenceThresholdDb) {
      for (let bin = 0; bin < spectrum.length; bin++) spectrum[bin] = (spectrum[bin] as number) + (power[bin] as number)
    }
    frames.push({
      startMs: start / pcm.sampleRate * 1000,
      endMs: end / pcm.sampleRate * 1000,
      levelDb,
      rms,
      peakShare: facts.peakShare,
      flatness: facts.flatness,
      voiceShare: facts.voiceShare,
      ...facts.peakHz === undefined ? {} : { peakHz: facts.peakHz },
      clipped: anyClipped(pcm, start, end, settings.clipLevel),
    })
  }
  return { frames, spectrum, binHz }
}

function anyClipped(pcm: PcmAudio, start: number, end: number, level: number): boolean {
  for (const channel of pcm.channels) {
    for (let index = start; index < end; index++) if (Math.abs(channel[index] as number) >= level) return true
  }
  return false
}

/**
 * Runs of clipped samples on every channel.
 * @param pcm - the samples.
 * @param level - linear clip level.
 * @param maxSpans - most spans listed, earliest first.
 * @returns the clipping summary.
 */
export function findClipping(pcm: PcmAudio, level: number, maxSpans: number): AudioClipping {
  const spans: AudioSpan[] = []
  let runs = 0
  let samples = 0
  for (const channel of pcm.channels) {
    let runStart = -1
    for (let index = 0; index <= channel.length; index++) {
      const clipped = index < channel.length && Math.abs(channel[index] as number) >= level
      if (clipped) {
        samples++
        if (runStart < 0) runStart = index
      } else if (runStart >= 0) {
        runs++
        spans.push({ startMs: runStart / pcm.sampleRate * 1000, endMs: index / pcm.sampleRate * 1000 })
        runStart = -1
      }
    }
  }
  spans.sort((a, b) => a.startMs - b.startMs)
  return { runs, samples, spans: spans.slice(0, maxSpans) }
}

/**
 * Energy share per band of a power spectrum.
 * @param power - power per bin.
 * @param binHz - bin width in hertz.
 * @returns the shares; all zero when there is no power.
 */
export function bandShares(power: Float64Array, binHz: number): AudioBands {
  const sums = [0, 0, 0, 0]
  for (let bin = 1; bin < power.length; bin++) {
    const hz = bin * binHz
    const band = hz < 250 ? 0 : hz < 2000 ? 1 : hz < 6000 ? 2 : 3
    sums[band] = (sums[band] as number) + (power[bin] as number)
  }
  const total = sums.reduce((sum, value) => sum + value, 0)
  const share = (index: number): number => total > 0 ? (sums[index] as number) / total : 0
  return { subBass: share(0), lowMid: share(1), highMid: share(2), high: share(3) }
}

/**
 * Signal metrics of decoded audio.
 * @param pcm - the samples.
 * @param settings - frame length and thresholds.
 * @returns the metrics.
 */
export function analyse(pcm: PcmAudio, settings: AnalysisSettings): AudioMetrics {
  const mono = mixDown(pcm)
  let squares = 0
  for (const value of mono) squares += value * value
  let peak = 0
  for (const channel of pcm.channels) for (const value of channel) peak = Math.max(peak, Math.abs(value))
  const { frames, spectrum, binHz } = measureFrames(pcm, settings)
  const silent = frames.map(frame => frame.levelDb < settings.silenceThresholdDb)
  const firstSound = silent.indexOf(false)
  const lastSound = silent.lastIndexOf(false)
  const durationMs = mono.length / pcm.sampleRate * 1000
  const facts = spectrumFacts(spectrum, binHz)
  return {
    rmsDb: mono.length === 0 ? -Infinity : toDb(Math.sqrt(squares / mono.length)),
    peakDb: toDb(peak),
    leadingSilenceMs: firstSound < 0 ? durationMs : (frames[firstSound] as Frame).startMs,
    trailingSilenceMs: lastSound < 0 ? durationMs : durationMs - (frames[lastSound] as Frame).endMs,
    silentShare: frames.length === 0 ? 1 : silent.filter(Boolean).length / frames.length,
    clipping: findClipping(pcm, settings.clipLevel, settings.maxEvents),
    ...facts.peakHz === undefined ? {} : { dominantHz: facts.peakHz },
    bands: bandShares(spectrum, binHz),
  }
}

/**
 * Label one frame before the run-level speech check.
 * @param frame - the frame.
 * @param settings - thresholds.
 * @returns the frame's label.
 */
export function classifyFrame(frame: Frame, settings: AnalysisSettings): AudioEventKind {
  if (frame.levelDb < settings.silenceThresholdDb) return 'silence'
  if (frame.peakShare >= settings.toneShare) return 'tone'
  if (frame.flatness >= settings.noiseFlatness) return 'noise'
  if (frame.voiceShare >= settings.speechShare) return 'speech'
  return 'sound'
}

/** Two tone frames belong to the same note when their peaks are within this ratio. */
const SAME_NOTE_RATIO = 1.03

/**
 * Event segments: frames labelled by {@link classifyFrame}, voice-band runs without syllable-rate level changes
 * relabelled `sound`, and neighbouring frames with the same label (and, for tones, the same note) merged.
 * @param frames - the measured frames.
 * @param settings - thresholds.
 * @returns every segment, in time order.
 */
export function segmentEvents(frames: readonly Frame[], settings: AnalysisSettings): AudioEvent[] {
  const labels = frames.map(frame => classifyFrame(frame, settings))
  for (let start = 0; start < labels.length;) {
    let end = start
    while (end < labels.length && labels[end] === labels[start]) end++
    if (labels[start] === 'speech' && levelSpread(frames.slice(start, end)) < settings.speechModulationDb) {
      for (let index = start; index < end; index++) labels[index] = 'sound'
    }
    start = end
  }
  const events: AudioEvent[] = []
  let group: Frame[] = []
  const flush = (): void => {
    const [first] = group
    if (first === undefined) return
    const kind = labels[frames.indexOf(first)] as AudioEventKind
    const last = group[group.length - 1] as Frame
    const squares = group.reduce((sum, frame) => sum + frame.rms ** 2 * (frame.endMs - frame.startMs), 0)
    const frequency = kind === 'tone' ? median(group.map(frame => frame.peakHz as number)) : undefined
    events.push({
      kind,
      startMs: first.startMs,
      endMs: last.endMs,
      levelDb: toDb(Math.sqrt(squares / (last.endMs - first.startMs))),
      ...frequency === undefined ? {} : { frequencyHz: frequency },
      clipped: group.some(frame => frame.clipped),
    })
    group = []
  }
  frames.forEach((frame, index) => {
    const previous = group[group.length - 1]
    const label = labels[index] as AudioEventKind
    const continues = previous !== undefined && labels[index - 1] === label
      && (label !== 'tone' || sameNote(previous.peakHz as number, frame.peakHz as number))
    if (!continues) flush()
    group.push(frame)
  })
  flush()
  return events
}

function sameNote(a: number, b: number): boolean {
  return Math.max(a, b) / Math.min(a, b) <= SAME_NOTE_RATIO
}

function levelSpread(frames: readonly Frame[]): number {
  const levels = frames.map(frame => frame.levelDb)
  const mean = levels.reduce((sum, value) => sum + value, 0) / levels.length
  return Math.sqrt(levels.reduce((sum, value) => sum + (value - mean) ** 2, 0) / levels.length)
}

/** Median of a non-empty list: the mean of its two middle values, which are the same value for an odd count. */
function median(values: readonly number[]): number {
  const sorted = Float64Array.from(values).sort()
  return ((sorted[(sorted.length - 1) >> 1] as number) + (sorted[sorted.length >> 1] as number)) / 2
}

/**
 * Linear-interpolation resampling of one channel.
 * @param samples - the channel.
 * @param from - its sample rate.
 * @param to - the target sample rate.
 * @returns the resampled channel.
 */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return samples
  const length = Math.floor(samples.length * to / from)
  const out = new Float32Array(length)
  for (let index = 0; index < length; index++) {
    const position = index * from / to
    const left = Math.floor(position)
    const right = Math.min(samples.length - 1, left + 1)
    const fraction = position - left
    out[index] = (samples[left] as number) * (1 - fraction) + (samples[right] as number) * fraction
  }
  return out
}
