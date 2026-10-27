// @vitest-environment jsdom
/** The theme bootstrap injection row and the resulting pre-plugin browser theme. */
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootThemeInjection } from '../src/boot-theme.ts'
import type { ThemePreference } from '../src/theme-settings.ts'

const DARK_ATTRIBUTE = 'data-ds-dark-theme'

function mockSystemDark(matches: boolean): void {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches }) as MediaQueryList))
}

function executeBootstrap(preference?: ThemePreference, fontSize?: number): void {
  const row = bootThemeInjection(preference, fontSize)
  if (row.kind !== 'script') throw new Error('theme bootstrap row is not a script')
  runInNewContext(row.text, { document, matchMedia: globalThis.matchMedia })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.style.removeProperty('color-scheme')
  document.body.removeAttribute(DARK_ATTRIBUTE)
  document.body.style.removeProperty('--dsh-content-font-size')
})

describe('theme bootstrap row', () => {
  it('is a body script row, so it runs before the shell mount', () => {
    mockSystemDark(false)
    const row = bootThemeInjection('dark')
    expect(row).toMatchObject({ kind: 'script', placement: 'body' })
    executeBootstrap('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')
    expect(document.body.hasAttribute(DARK_ATTRIBUTE)).toBe(true)
  })

  it('lets durable light override a dark OS and clears stale dark state', () => {
    document.body.setAttribute(DARK_ATTRIBUTE, '')
    mockSystemDark(true)
    executeBootstrap('light')
    expect(document.documentElement.style.colorScheme).toBe('light')
    expect(document.body.hasAttribute(DARK_ATTRIBUTE)).toBe(false)
  })

  it.each([
    [true, 'dark', true],
    [false, 'light', false],
  ] as const)('resolves system=%s to %s', (matches, colorScheme, dark) => {
    mockSystemDark(matches)
    executeBootstrap('system')
    expect(document.documentElement.style.colorScheme).toBe(colorScheme)
    expect(document.body.hasAttribute(DARK_ATTRIBUTE)).toBe(dark)
  })

  it('defaults to system and falls back to light when matchMedia is unavailable', () => {
    vi.stubGlobal('matchMedia', undefined)
    executeBootstrap()
    expect(document.documentElement.style.colorScheme).toBe('light')
    expect(document.body.hasAttribute(DARK_ATTRIBUTE)).toBe(false)
  })

  it('writes the durable content font size and defaults it to 14px', () => {
    mockSystemDark(false)
    executeBootstrap('light', 17)
    expect(document.body.style.getPropertyValue('--dsh-content-font-size')).toBe('17px')
    executeBootstrap('light')
    expect(document.body.style.getPropertyValue('--dsh-content-font-size')).toBe('14px')
  })
})

describe('display preferences in the bootstrap', () => {
  function bootWith(stored: string | null): void {
    mockSystemDark(false)
    const row = bootThemeInjection('light')
    if (row.kind !== 'script') throw new Error('theme bootstrap row is not a script')
    runInNewContext(row.text, {
      document,
      matchMedia: globalThis.matchMedia,
      localStorage: { getItem: () => stored },
    })
  }

  afterEach(() => {
    document.body.removeAttribute('data-ta-density')
    document.body.removeAttribute('data-ta-contrast')
  })

  it('applies a stored density and contrast before the first paint', () => {
    bootWith(JSON.stringify({ density: 'compact', contrast: 'high' }))
    expect(document.body.getAttribute('data-ta-density')).toBe('compact')
    expect(document.body.getAttribute('data-ta-contrast')).toBe('high')
  })

  it('leaves the stylesheet defaults when nothing valid is stored', () => {
    bootWith(null)
    bootWith(JSON.stringify({ density: 'comfortable', contrast: 'system' }))
    bootWith(JSON.stringify({ density: 'gigantic', contrast: 7 }))
    bootWith('null')
    bootWith('{not json')
    expect(document.body.hasAttribute('data-ta-density')).toBe(false)
    expect(document.body.hasAttribute('data-ta-contrast')).toBe(false)
  })

  it('does not fail the bootstrap when storage is blocked', () => {
    mockSystemDark(false)
    const row = bootThemeInjection('light')
    if (row.kind !== 'script') throw new Error('theme bootstrap row is not a script')
    const blocked = {
      document,
      matchMedia: globalThis.matchMedia,
      get localStorage(): never { throw new Error('blocked') },
    }
    expect(() => { runInNewContext(row.text, blocked) }).not.toThrow()
    expect(document.documentElement.style.colorScheme).toBe('light')
  })
})
