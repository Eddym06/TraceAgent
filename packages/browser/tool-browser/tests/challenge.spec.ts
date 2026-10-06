import { describe, expect, it } from 'vitest'
import { CHALLENGE_NOTE, looksLikeChallenge } from '../src/challenge.ts'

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
