/**
 * `node:string_decoder` over the maintained userland copy.
 *
 * PTY output and HTTP bodies arrive in arbitrary chunks, so a decoder that
 * dropped the trailing bytes of a split character would corrupt every non-ASCII
 * character that happened to land on a boundary. The cases below split one
 * two-byte character and check both halves.
 */
import { describe, expect, it } from 'vitest'
import stringDecoder from '../../src/node/builtin_modules/implemented/string_decoder.ts'

describe('StringDecoder', () => {
  it('holds a split multi-byte character until the next chunk completes it', () => {
    const decoder = new stringDecoder.StringDecoder('utf8')
    const bytes = Buffer.from('añ', 'utf8')
    expect(decoder.write(bytes.subarray(0, 2))).toBe('a')
    expect(decoder.write(bytes.subarray(2))).toBe('ñ')
  })

  it('reports a replacement character for a truncated trailing sequence at end', () => {
    const decoder = new stringDecoder.StringDecoder('utf8')
    expect(decoder.write(Buffer.from([0x61, 0xc3]))).toBe('a')
    expect(decoder.end()).toBe('\ufffd')
  })
})
