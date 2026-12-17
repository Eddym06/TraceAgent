import { describe, expect, it } from 'vitest'
import { CHALLENGE_NOTE, looksLikeChallenge, observedText } from '../src/challenge.ts'
import type { Elem, Item } from '../src/observe.ts'

describe('looksLikeChallenge', () => {
  it('recognises Google unusual-traffic and CAPTCHA pages, in Spanish too', () => {
    expect(looksLikeChallenge('https://www.google.com/sorry/index?continue=x', '', '')).toBe(true)
    expect(looksLikeChallenge('https://example.com/', 'Just a moment...', '')).toBe(true)
    expect(looksLikeChallenge('https://example.com/', '', 'Our systems have detected unusual traffic from your computer network.')).toBe(true)
    expect(looksLikeChallenge('https://example.com/', '', 'Verifica que eres una persona')).toBe(true)
    expect(looksLikeChallenge('https://example.com/', '', 'No soy un robot')).toBe(true)
  })

  it('leaves ordinary pages alone', () => {
    expect(looksLikeChallenge('https://www.google.com/search?q=clima', 'clima - Buscar con Google', 'Resultados de búsqueda')).toBe(false)
    expect(looksLikeChallenge('https://example.com/blog', 'Robot Framework tutorial', 'How to write a captcha-free form')).toBe(false)
  })

  it('tells the model to ask the user instead of retrying', () => {
    expect(CHALLENGE_NOTE).toMatch(/Do not retry/)
    expect(CHALLENGE_NOTE).toMatch(/Browser panel/)
  })
})

describe('observedText', () => {
  const button = { k: 'e', e: { name: 'Verify you are human' } as unknown as Elem } as const
  const items: Item[] = [
    { k: 'h', level: 1, text: 'Checking your browser', y: 0, v: true },
    { k: 'g', name: 'main', y: 0, v: true },
    button,
    { k: 't', text: 'Ray ID 1234', y: 40, v: false },
  ]

  it('joins headings, text and element names in page order', () => {
    expect(observedText(items)).toBe('Checking your browser\nVerify you are human\nRay ID 1234')
  })

  it('feeds the challenge check the same way the page text did', () => {
    expect(looksLikeChallenge('https://example.com/', '', observedText(items))).toBe(true)
  })

  it('stops at the limit', () => {
    expect(observedText(items, 10)).toBe('Checking y')
  })
})
