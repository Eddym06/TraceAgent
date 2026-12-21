/**
 * RIFF/WAVE decoding and encoding: integer PCM (8, 16, 24, 32 bits), IEEE float (32, 64 bits), and
 * `WAVE_FORMAT_EXTENSIBLE` wrapping either. Other WAV codecs (ADPCM, A-law, µ-law) are reported as unsupported so
 * the provider can hand them to ffmpeg.
 * @module @eddym06/traceagent-audio-local/wav
 */

import { AudioError } from '@eddym06/traceagent-audio'
import type { PcmAudio } from '@eddym06/traceagent-audio'

/** A decoded WAV stream. */
export interface DecodedWav {
  readonly pcm: PcmAudio
  /** Codec name in ffmpeg's vocabulary, such as `pcm_s16le` or `pcm_f32le`. */
  readonly codec: string
  /** Duration of the whole data chunk, in milliseconds. */
  readonly durationMs: number
  /** True when only the first `maxDurationMs` were decoded. */
  readonly truncated: boolean
}

const PCM = 1
const FLOAT = 3
const EXTENSIBLE = 0xfffe

/**
 * Whether bytes start with a RIFF/WAVE header.
 * @param bytes - the file's first bytes.
 * @returns true for a WAV file.
 */
export function isWav(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WAVE'
}

/**
 * Decode a WAV file, at most its first `maxDurationMs`.
 * @param bytes - the whole file.
 * @param maxDurationMs - most milliseconds decoded.
 * @returns the samples and stream facts.
 * @throws {@link AudioError} `AUDIO_INVALID_FILE` for a damaged file, `AUDIO_UNSUPPORTED_FORMAT` for another codec.
 */
export function decodeWav(bytes: Uint8Array, maxDurationMs: number): DecodedWav {
  if (!isWav(bytes)) throw new AudioError('not a RIFF/WAVE file', 'AUDIO_INVALID_FILE')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let format: { tag: number; channels: number; sampleRate: number; blockAlign: number; bits: number } | undefined
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = ascii(bytes, offset, 4)
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > bytes.length) throw new AudioError('the WAV fmt chunk is too short', 'AUDIO_INVALID_FILE')
      let tag = view.getUint16(body, true)
      if (tag === EXTENSIBLE && size >= 40 && body + 26 <= bytes.length) tag = view.getUint16(body + 24, true)
      format = {
        tag,
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        blockAlign: view.getUint16(body + 12, true),
        bits: view.getUint16(body + 14, true),
      }
    } else if (id === 'data') {
      if (format === undefined) throw new AudioError('the WAV data chunk comes before its fmt chunk', 'AUDIO_INVALID_FILE')
      // A streamed WAV writer may leave the size at its maximum; the bytes present are the data.
      return decodeData(view, body, Math.min(size, bytes.length - body), format, maxDurationMs)
    }
    offset = body + size + (size % 2)
  }
  throw new AudioError(format === undefined ? 'the WAV file has no fmt chunk' : 'the WAV file has no data chunk', 'AUDIO_INVALID_FILE')
}

function decodeData(
  view: DataView,
  start: number,
  length: number,
  format: { tag: number; channels: number; sampleRate: number; blockAlign: number; bits: number },
  maxDurationMs: number,
): DecodedWav {
  const { tag, channels, sampleRate, bits } = format
  const codec = codecName(tag, bits)
  if (channels === 0 || sampleRate === 0) throw new AudioError('the WAV file declares no channels or no sample rate', 'AUDIO_INVALID_FILE')
  const bytesPerSample = bits / 8
  const frameBytes = Math.max(format.blockAlign, bytesPerSample * channels)
  const frames = Math.floor(length / frameBytes)
  const limit = Math.min(frames, Math.floor(sampleRate * maxDurationMs / 1000))
  const read = sampleReader(view, tag, bits)
  const out = Array.from({ length: channels }, () => new Float32Array(limit))
  for (let frame = 0; frame < limit; frame++) {
    const base = start + frame * frameBytes
    for (let channel = 0; channel < channels; channel++) {
      (out[channel] as Float32Array)[frame] = read(base + channel * bytesPerSample)
    }
  }
  return { pcm: { sampleRate, channels: out }, codec, durationMs: frames / sampleRate * 1000, truncated: limit < frames }
}

function codecName(tag: number, bits: number): string {
  if (tag === PCM && [8, 16, 24, 32].includes(bits)) return bits === 8 ? 'pcm_u8' : `pcm_s${String(bits)}le`
  if (tag === FLOAT && (bits === 32 || bits === 64)) return `pcm_f${String(bits)}le`
  throw new AudioError(`WAV format tag ${String(tag)} with ${String(bits)}-bit samples is not decoded here`, 'AUDIO_UNSUPPORTED_FORMAT')
}

function sampleReader(view: DataView, tag: number, bits: number): (at: number) => number {
  if (tag === FLOAT) return bits === 32 ? at => view.getFloat32(at, true) : at => view.getFloat64(at, true)
  switch (bits) {
    case 8: return at => (view.getUint8(at) - 128) / 128
    case 16: return at => view.getInt16(at, true) / 32768
    case 24: return at => ((view.getUint8(at + 2) << 24 | view.getUint8(at + 1) << 16 | view.getUint8(at) << 8) >> 8) / 8388608
    default: return at => view.getInt32(at, true) / 2147483648
  }
}

/**
 * Encode samples as a 16-bit PCM WAV file; samples outside `[-1, 1]` are limited to it.
 * @param pcm - the samples.
 * @returns the file bytes.
 */
export function encodeWav16(pcm: PcmAudio): Uint8Array {
  const channels = pcm.channels.length
  const frames = pcm.channels[0]?.length ?? 0
  const dataBytes = frames * channels * 2
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  writeAscii(bytes, 0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(bytes, 8, 'WAVE')
  writeAscii(bytes, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, PCM, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, pcm.sampleRate, true)
  view.setUint32(28, pcm.sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  writeAscii(bytes, 36, 'data')
  view.setUint32(40, dataBytes, true)
  let at = 44
  for (let frame = 0; frame < frames; frame++) {
    for (const channel of pcm.channels) {
      const value = Math.max(-1, Math.min(1, channel[frame] as number))
      view.setInt16(at, value < 0 ? Math.round(value * 32768) : Math.round(value * 32767), true)
      at += 2
    }
  }
  return bytes
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length))
}

function writeAscii(bytes: Uint8Array, start: number, text: string): void {
  for (let index = 0; index < text.length; index++) bytes[start + index] = text.charCodeAt(index)
}
