import { describe, expect, it } from 'vitest'
import { svgFingerprint } from '../src/snapshot.ts'

const fingerprintOf = svgFingerprint
describe('svg fingerprint', () => {
  it('does not depend on how many components rendered before the one that generated the ids', () => {
    const glyph = (id: string) =>
      `<svg><defs><clipPath id="${id}-clip"><path d="M0 0"/></clipPath></defs><g clip-path="url(#${id}-clip)"/></svg>`
    expect(fingerprintOf(glyph('tgr1a'))).toBe(fingerprintOf(glyph('tgr9z')))
  })

  it('renumbers React raw ids the same way', () => {
    const icon = (id: string) => `<svg><linearGradient id="${id}"/><rect fill="url(#${id})"/></svg>`
    expect(fingerprintOf(icon(':r0:'))).toBe(fingerprintOf(icon(':rb:')))
  })

  it('keeps distinct ids distinct, so a markup that really differs still fingerprints differently', () => {
    const one = '<svg><g id="tga-x"/><use href="#tga-x"/></svg>'
    const two = '<svg><g id="tga-x"/><use href="#tgb-x"/></svg>'
    expect(fingerprintOf(one)).not.toBe(fingerprintOf(two))
  })

  it('still changes when the artwork changes', () => {
    expect(fingerprintOf('<svg><path d="M0 0L1 1"/></svg>')).not.toBe(fingerprintOf('<svg><path d="M0 0L2 2"/></svg>'))
  })

  it('ignores where an embedded image is served from, since that differs between environments', () => {
    const picture = (href: string) => `<svg><image href="${href}"/></svg>`
    const inline = picture('data:image/webp;base64,UklGRgAAAABXRUJQ')
    const blob = picture('blob:nodedata:8c1f0e9a-0000-4000-8000-000000000001')
    expect(fingerprintOf(inline)).toBe(fingerprintOf(blob))
    expect(fingerprintOf(blob)).toBe(fingerprintOf(picture('blob:http://localhost/abc-123')))
  })
})
