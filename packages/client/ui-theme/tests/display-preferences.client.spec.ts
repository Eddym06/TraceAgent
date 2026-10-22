// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyDisplayPreferences, clearDisplayPreferences, DEFAULT_DISPLAY, DISPLAY_STORAGE_KEY, readDisplayPreferences, writeDisplayPreferences,
} from '../src/display-preferences.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  clearDisplayPreferences(document.body)
})

const storage = (value: string | null) => ({ getItem: (key: string) => key === DISPLAY_STORAGE_KEY ? value : null })

describe('readDisplayPreferences', () => {
  it('returns the defaults when nothing is stored or storage is absent', () => {
    expect(readDisplayPreferences(storage(null))).toEqual(DEFAULT_DISPLAY)
    expect(readDisplayPreferences(storage(null))).toEqual(DEFAULT_DISPLAY)
  })

  it('keeps each valid field and defaults only the invalid ones', () => {
    expect(readDisplayPreferences(storage(JSON.stringify({ density: 'spacious', contrast: 'high' })))).toEqual({ density: 'spacious', contrast: 'high' })
    expect(readDisplayPreferences(storage(JSON.stringify({ density: 'spacious', contrast: 'loud' })))).toEqual({ density: 'spacious', contrast: 'system' })
    expect(readDisplayPreferences(storage(JSON.stringify({ density: 4 })))).toEqual(DEFAULT_DISPLAY)
  })

  it('survives garbage and throwing storage', () => {
    expect(readDisplayPreferences(storage('{oops'))).toEqual(DEFAULT_DISPLAY)
    expect(readDisplayPreferences(storage('null'))).toEqual(DEFAULT_DISPLAY)
    expect(readDisplayPreferences({ getItem: () => { throw new Error('blocked') } })).toEqual(DEFAULT_DISPLAY)
  })

  it('reads the browser storage by default, and tolerates it being unavailable or blocked', () => {
    localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify({ density: 'compact', contrast: 'normal' }))
    expect(readDisplayPreferences()).toEqual({ density: 'compact', contrast: 'normal' })
    localStorage.removeItem(DISPLAY_STORAGE_KEY)
    vi.stubGlobal('localStorage', undefined)
    expect(readDisplayPreferences()).toEqual(DEFAULT_DISPLAY)
    vi.unstubAllGlobals()
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied') } })
    try {
      expect(readDisplayPreferences()).toEqual(DEFAULT_DISPLAY)
    } finally {
      if (original !== undefined) Object.defineProperty(globalThis, 'localStorage', original)
    }
  })
})

describe('writeDisplayPreferences', () => {
  it('stores the preferences as JSON under the shared key', () => {
    const written: Array<[string, string]> = []
    writeDisplayPreferences({ density: 'compact', contrast: 'high' }, { setItem: (key, value) => { written.push([key, value]) } })
    expect(written).toEqual([[DISPLAY_STORAGE_KEY, JSON.stringify({ density: 'compact', contrast: 'high' })]])
  })

  it('does not throw when storage is blocked or absent', () => {
    const blocked = { setItem: () => { throw new Error('full') } }
    expect(() => { writeDisplayPreferences(DEFAULT_DISPLAY, blocked) }).not.toThrow()
    vi.stubGlobal('localStorage', undefined)
    expect(() => { writeDisplayPreferences(DEFAULT_DISPLAY) }).not.toThrow()
  })
})

describe('applyDisplayPreferences', () => {
  it('sets attributes for the non-default choices and removes them for the defaults', () => {
    applyDisplayPreferences(document.body, { density: 'compact', contrast: 'high' })
    expect(document.body.getAttribute('data-ta-density')).toBe('compact')
    expect(document.body.getAttribute('data-ta-contrast')).toBe('high')
    applyDisplayPreferences(document.body, { density: 'comfortable', contrast: 'system' })
    expect(document.body.hasAttribute('data-ta-density')).toBe(false)
    expect(document.body.hasAttribute('data-ta-contrast')).toBe(false)
    applyDisplayPreferences(document.body, { density: 'spacious', contrast: 'normal' })
    expect(document.body.getAttribute('data-ta-density')).toBe('spacious')
    expect(document.body.getAttribute('data-ta-contrast')).toBe('normal')
  })

  it('clears what it wrote', () => {
    applyDisplayPreferences(document.body, { density: 'compact', contrast: 'high' })
    clearDisplayPreferences(document.body)
    expect(document.body.hasAttribute('data-ta-density')).toBe(false)
    expect(document.body.hasAttribute('data-ta-contrast')).toBe(false)
  })
})
