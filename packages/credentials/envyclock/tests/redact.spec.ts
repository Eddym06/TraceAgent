import { describe, expect, it } from 'vitest'
import { maskFor, Redactor } from '../src/redact.ts'

const VALUE = 'fake/Key+9 "x"&ñ-2026'
const MASK = maskFor('KEY')

function redactor(value = VALUE): Redactor {
  return new Redactor([{ name: 'KEY', value }])
}

describe('Redactor.text', () => {
  it.each([
    ['as written', VALUE],
    ['inside a JSON string', JSON.stringify(VALUE).slice(1, -1)],
    ['percent-encoded', encodeURIComponent(VALUE)],
    ['form-encoded', encodeURIComponent(VALUE).replaceAll('%20', '+')],
    ['in lower-case hexadecimal', Buffer.from(VALUE).toString('hex')],
    ['in upper-case hexadecimal', Buffer.from(VALUE).toString('hex').toUpperCase()],
  ])('hides a value %s', (_label, spelling) => {
    expect(redactor().text(`before ${spelling} after`)).toBe(`before ${MASK} after`)
  })

  it.each([0, 1, 2, 3, 4])('hides a value in Base64 behind a prefix of %i bytes', (length) => {
    const bytes = Buffer.from('p'.repeat(length) + VALUE)
    for (const encoding of ['base64', 'base64url'] as const) {
      const shown = redactor().text(bytes.toString(encoding))
      expect(shown).toContain(MASK)
      // At most the characters that also carry bits of the prefix or the padding remain.
      expect(shown.replace(MASK, '').length).toBeLessThanOrEqual(Math.ceil(length * 8 / 6) + 4)
    }
  })

  it('hides a value cut off at either end, as between two chunks of output', () => {
    expect(redactor().text(`tail ${VALUE.slice(0, 9)}`)).toBe(`tail ${MASK}`)
    expect(redactor().text(`${VALUE.slice(-9)} head`)).toBe(`${MASK} head`)
    expect(redactor().text(`tail ${VALUE.slice(0, 5)}`)).toBe(`tail ${VALUE.slice(0, 5)}`)
  })

  it('hides both pieces of a value that text was put between, wherever it was cut', () => {
    for (let cut = 1; cut < VALUE.length; cut += 1) {
      const text = `log ${VALUE.slice(0, cut)}\n[stderr]\nwarning\n${VALUE.slice(cut)} end`
      const shown = redactor().text(text)
      // With both pieces under six characters nothing identifies them; this value is longer than that.
      expect(shown).toBe(`log ${MASK}\n[stderr]\nwarning\n${MASK} end`)
      // Read at another moment, the heading and the second piece follow without a line break.
      const glued = redactor().text(`log ${VALUE.slice(0, cut)}[stderr]\nwarn${VALUE.slice(cut)} end`)
      const visible = glued.replaceAll(MASK, '').replace('log ', '').replace('[stderr]\nwarn', '').replace(' end', '')
      expect(visible.length).toBeLessThanOrEqual(5)
    }
    const encoded = Buffer.from(VALUE).toString('hex')
    expect(redactor().text(`${encoded.slice(0, 20)}\n[note]\n${encoded.slice(20)}\n`)).toBe(`${MASK}\n[note]\n${MASK}\n`)
  })

  it('leaves a piece whose other half is missing, and pieces many texts share', () => {
    const inside = `log ${VALUE.slice(0, 9)}\nmore\n${VALUE.slice(-9)} end`
    expect(redactor(`${VALUE}, longer`).text(inside)).toBe(inside)
    const similar = 'fake-address-v2 has 1 more\n1'
    expect(redactor('fake-address-v1').text(similar)).toBe(similar)
    const address = redactor('postgres://me:fake-pass@db.example.com/shop')
    for (const text of ['postgres', 'run postgres', 'see postgres://', 'postgres\nredis\n']) expect(address.text(text)).toBe(text)
    expect(address.text('at postgres://me:fake-p')).toBe(`at ${MASK}`)
  })

  it('hides overlapping pieces as one', () => {
    const both = new Redactor([{ name: 'ONE', value: 'fake-aaaa-bbbb' }, { name: 'TWO', value: 'aaaa-bbbb-cccc' }])
    expect(both.text('x fake-aaaa-bbb')).toBe('x [EnvyClock:ONE]')
    expect(both.text('aaaa-bbbb-ccc')).toBe('[EnvyClock:TWO]')
    const chained = new Redactor([{ name: 'ONE', value: 'fake-aaaa-bbbb' }, { name: 'TWO', value: 'bbbb-cccc-dddd' }])
    expect(chained.text('aaaa-bbbb-cccc')).toBe('[EnvyClock:ONE]')
  })

  it('hides the long lines of a value with several lines, and leaves the armor every key shares', () => {
    const pem = '-----BEGIN FAKE KEY-----\r\nMIIfakefakefake0123456789\nshort\n-----END FAKE KEY-----'
    const text = redactor(pem).text('  | MIIfakefakefake0123456789\n  | -----BEGIN FAKE KEY-----\n  | short')
    expect(text).toBe(`  | ${MASK}\n  | -----BEGIN FAKE KEY-----\n  | short`)
  })

  it('masks the longer value whole when one contains another', () => {
    const both = new Redactor([{ name: 'SHORT', value: 'fake-token' }, { name: 'LONG', value: 'fake-token-extended' }])
    expect(both.text('a fake-token-extended b fake-token c')).toBe('a [EnvyClock:LONG] b [EnvyClock:SHORT] c')
  })

  it('names a value two entries share after the first one, and skips Base64 runs too short to identify it', () => {
    const shared = new Redactor([{ name: 'ONE', value: 'fakes1' }, { name: 'TWO', value: 'fakes1' }])
    expect(shared.text('is fakes1 ok')).toBe('is [EnvyClock:ONE] ok')
    expect(shared.text(`run ${Buffer.from('xfakes1').toString('base64')} ok`)).not.toContain('EnvyClock')
  })

  it('accepts a value with a lone surrogate', () => {
    expect(redactor('fake\ud800value').text('is fake\ud800value ok')).toBe(`is ${MASK} ok`)
  })

  it('returns ordinary text, short text, and everything while it hides nothing', () => {
    expect(redactor().text('nothing to hide here')).toBe('nothing to hide here')
    expect(redactor().text('tiny')).toBe('tiny')
    expect(new Redactor([]).text(VALUE)).toBe(VALUE)
  })
})

describe('Redactor.json', () => {
  it('hides values at any depth and leaves keys and other types alone', () => {
    const input = { a: [`x ${VALUE}`, 1, null, true], b: { c: VALUE }, d: 'plain text' }
    expect(redactor().json(input)).toEqual({ a: [`x ${MASK}`, 1, null, true], b: { c: MASK }, d: 'plain text' })
  })

  it('returns the same reference when nothing changes', () => {
    const input = { a: ['plain text', 1], b: { c: null } }
    expect(redactor().json(input)).toBe(input)
    expect(new Redactor([]).json(input)).toBe(input)
  })
})
