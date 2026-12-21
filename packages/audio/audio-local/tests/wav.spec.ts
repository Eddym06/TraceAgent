import { describe, expect, it } from 'vitest'
import { encodeWav16 } from '@eddym06/traceagent-audio'
import { decodeWav, isWav } from '../src/index.ts'
import { mono, wav } from './signals.ts'

const RAMP = Float32Array.from([0, 0.5, -0.5, 0.25, -1, 1])

function decoded(bytes: Uint8Array): number[] {
  return [...(decodeWav(bytes, 10_000).pcm.channels[0] as Float32Array)]
}

describe('decodeWav', () => {
  it('decodes 16-bit PCM and names the codec', () => {
    const result = decodeWav(wav(mono(RAMP, 6)), 10_000)
    expect(result.codec).toBe('pcm_s16le')
    expect(result.durationMs).toBe(1000)
    expect(result.truncated).toBe(false)
    expect(decoded(wav(mono(RAMP, 6))).map(value => Number(value.toFixed(3)))).toEqual([0, 0.5, -0.5, 0.25, -1, 1])
  })

  it('decodes 8, 24, and 32-bit integers and 32 and 64-bit floats', () => {
    for (const [tag, bits, codec] of [[1, 8, 'pcm_u8'], [1, 24, 'pcm_s24le'], [1, 32, 'pcm_s32le'], [3, 32, 'pcm_f32le'], [3, 64, 'pcm_f64le']] as const) {
      const bytes = wav(mono(RAMP, 6), { tag, bits })
      expect(decodeWav(bytes, 10_000).codec).toBe(codec)
      expect(decoded(bytes).map(value => Number(value.toFixed(1)))).toEqual([0, 0.5, -0.5, 0.3, -1, 1])
    }
  })

  it('reads WAVE_FORMAT_EXTENSIBLE, stereo, odd padded chunks, and a streamed data size', () => {
    const list = new Uint8Array(10)
    list.set([0x4c, 0x49, 0x53, 0x54, 1, 0, 0, 0, 7, 0])
    const stereo = { sampleRate: 6, channels: [RAMP, RAMP.map(value => -value)] }
    const result = decodeWav(wav(stereo, { extensible: true, tag: 3, bits: 32, before: list, dataSize: 0xffffffff }), 10_000)
    expect(result.codec).toBe('pcm_f32le')
    expect(result.pcm.channels).toHaveLength(2)
    expect([...(result.pcm.channels[1] as Float32Array)]).toEqual([...RAMP.map(value => -value)])
  })

  it('stops at maxDurationMs', () => {
    const result = decodeWav(wav(mono(RAMP, 6)), 500)
    expect(result.pcm.channels[0]).toHaveLength(3)
    expect(result.truncated).toBe(true)
    expect(result.durationMs).toBe(1000)
  })

  it('rejects damaged files and names other codecs as unsupported', () => {
    const good = wav(mono(RAMP, 6))
    expect(() => decodeWav(new Uint8Array(4), 1)).toThrow(expect.objectContaining({ code: 'AUDIO_INVALID_FILE' }))
    expect(() => decodeWav(wav(mono(RAMP, 6), { tag: 6, bits: 8 }), 1)).toThrow(expect.objectContaining({ code: 'AUDIO_UNSUPPORTED_FORMAT' }))
    expect(() => decodeWav(wav(mono(RAMP, 6), { tag: 1, bits: 40 }), 1)).toThrow(expect.objectContaining({ code: 'AUDIO_UNSUPPORTED_FORMAT' }))
    const float16 = good.slice()
    new DataView(float16.buffer).setUint16(20, 3, true)
    expect(() => decodeWav(float16, 1)).toThrow(expect.objectContaining({ code: 'AUDIO_UNSUPPORTED_FORMAT' }))

    const shortFmt = good.slice()
    new DataView(shortFmt.buffer).setUint32(16, 8, true)
    expect(() => decodeWav(shortFmt, 1)).toThrow(/fmt chunk is too short/)
    expect(() => decodeWav(good.slice(0, 30), 1)).toThrow(/fmt chunk is too short/)

    const dataFirst = good.slice()
    dataFirst.set([0x64, 0x61, 0x74, 0x61], 12)
    expect(() => decodeWav(dataFirst, 1)).toThrow(/data chunk comes before its fmt chunk/)
    expect(() => decodeWav(good.slice(0, 12), 1)).toThrow(/no fmt chunk/)
    expect(() => decodeWav(good.slice(0, 36), 1)).toThrow(/no data chunk/)

    const noChannels = good.slice()
    new DataView(noChannels.buffer).setUint16(22, 0, true)
    expect(() => decodeWav(noChannels, 1)).toThrow(/no channels or no sample rate/)
  })
})

describe('encodeWav16 and isWav', () => {
  it('writes a 16-bit file that decodes back, limiting samples to full scale', () => {
    const bytes = encodeWav16({ sampleRate: 8, channels: [Float32Array.from([0, 2, -2]), Float32Array.from([0.5, 0, 0])] })
    expect(isWav(bytes)).toBe(true)
    const result = decodeWav(bytes, 10_000)
    expect(result.pcm.sampleRate).toBe(8)
    expect([...(result.pcm.channels[0] as Float32Array)].map(value => Number(value.toFixed(3)))).toEqual([0, 1, -1])
    expect(isWav(new Uint8Array(12))).toBe(false)
  })

  it('writes an empty file for no channels', () => {
    expect(encodeWav16({ sampleRate: 8, channels: [] })).toHaveLength(44)
  })
})
