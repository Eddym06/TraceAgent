import type { PcmAudio } from '@eddym06/traceagent-audio'

export const RATE = 48000

/** Mono samples from a function of time in seconds. */
export function signal(seconds: number, at: (t: number, index: number) => number, rate = RATE): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate))
  for (let index = 0; index < out.length; index++) out[index] = at(index / rate, index)
  return out
}

export const sine = (hz: number, amplitude: number) => (t: number): number => amplitude * Math.sin(2 * Math.PI * hz * t)

/** Deterministic uniform noise in [-amplitude, amplitude]. */
export function noise(amplitude: number): (t: number, index: number) => number {
  let state = 12345
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return amplitude * (state / 1073741824 - 1)
  }
}

/** Harmonics of 150 Hz from 300 Hz to 3 kHz, with an optional 4 Hz level swing. */
export function voiceLike(amplitude: number, swing: boolean): (t: number) => number {
  return (t) => {
    let sum = 0
    for (let k = 2; k <= 20; k++) sum += Math.sin(2 * Math.PI * 150 * k * t + k)
    const envelope = swing ? 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t) : 1
    return amplitude * envelope * sum / 19
  }
}

export function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

export const mono = (samples: Float32Array, rate = RATE): PcmAudio => ({ sampleRate: rate, channels: [samples] })

export interface WavOptions {
  readonly tag?: number
  readonly bits?: number
  readonly extensible?: boolean
  /** Extra chunk inserted before fmt. */
  readonly before?: Uint8Array
  readonly dataSize?: number
}

/** Encode samples as a WAV file with any sample format. */
export function wav(pcm: PcmAudio, options: WavOptions = {}): Uint8Array {
  const tag = options.tag ?? 1
  const bits = options.bits ?? 16
  const channels = pcm.channels.length
  const frames = pcm.channels[0]?.length ?? 0
  const bytesPerSample = bits / 8
  const dataBytes = frames * channels * bytesPerSample
  const fmtSize = options.extensible === true ? 40 : 16
  const before = options.before ?? new Uint8Array()
  const total = 12 + before.length + 8 + fmtSize + 8 + dataBytes
  const bytes = new Uint8Array(total)
  const view = new DataView(bytes.buffer)
  const ascii = (at: number, text: string): void => {
    for (let index = 0; index < text.length; index++) bytes[at + index] = text.charCodeAt(index)
  }
  ascii(0, 'RIFF')
  view.setUint32(4, total - 8, true)
  ascii(8, 'WAVE')
  bytes.set(before, 12)
  let at = 12 + before.length
  ascii(at, 'fmt ')
  view.setUint32(at + 4, fmtSize, true)
  view.setUint16(at + 8, options.extensible === true ? 0xfffe : tag, true)
  view.setUint16(at + 10, channels, true)
  view.setUint32(at + 12, pcm.sampleRate, true)
  view.setUint32(at + 16, pcm.sampleRate * channels * bytesPerSample, true)
  view.setUint16(at + 20, channels * bytesPerSample, true)
  view.setUint16(at + 22, bits, true)
  if (options.extensible === true) {
    view.setUint16(at + 24, 22, true)
    view.setUint16(at + 26, bits, true)
    view.setUint32(at + 28, 0, true)
    view.setUint16(at + 32, tag, true)
  }
  at += 8 + fmtSize
  ascii(at, 'data')
  view.setUint32(at + 4, options.dataSize ?? dataBytes, true)
  at += 8
  for (let frame = 0; frame < frames; frame++) {
    for (const channel of pcm.channels) {
      const value = Math.max(-1, Math.min(1, channel[frame] as number))
      if (tag === 3) {
        if (bits === 32) view.setFloat32(at, value, true)
        else view.setFloat64(at, value, true)
      } else if (bits === 8) {
        view.setUint8(at, Math.round(value * 127) + 128)
      } else if (bits === 16) {
        view.setInt16(at, Math.round(value * 32767), true)
      } else if (bits === 24) {
        const int = Math.round(value * 8388607)
        view.setUint8(at, int & 0xff)
        view.setUint8(at + 1, (int >> 8) & 0xff)
        view.setUint8(at + 2, (int >> 16) & 0xff)
      } else {
        view.setInt32(at, Math.round(value * 2147483647), true)
      }
      at += bytesPerSample
    }
  }
  return bytes
}
