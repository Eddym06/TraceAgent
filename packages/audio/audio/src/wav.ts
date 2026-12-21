/**
 * A 16-bit PCM WAV writer, shared by the providers that hand audio to external programs and the consumers that save
 * clips.
 * @module @eddym06/traceagent-audio/wav
 */

import type { PcmAudio } from './types.ts'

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
  view.setUint16(20, 1, true)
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

function writeAscii(bytes: Uint8Array, start: number, text: string): void {
  for (let index = 0; index < text.length; index++) bytes[start + index] = text.charCodeAt(index)
}
