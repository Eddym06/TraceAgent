/**
 * Per-browser display preferences: interface density and contrast. They shape
 * how this browser renders the interface, so they live in `localStorage`
 * beside the theme bootstrap instead of the Host settings document; the
 * attributes they drive on `body` are read by the token sheet
 * (`traceagent-tokens.css`).
 */

/** Spacing scale choices; `comfortable` is the stylesheet default. */
export const DENSITIES = ['compact', 'comfortable', 'spacious'] as const

/** Contrast choices: follow the operating system, or force normal or high. */
export const CONTRASTS = ['system', 'normal', 'high'] as const

/** A display density choice. */
export type Density = typeof DENSITIES[number]
/** A display contrast choice. */
export type Contrast = typeof CONTRASTS[number]

/** One browser's display preferences. */
export interface DisplayPreferences {
  readonly density: Density
  readonly contrast: Contrast
}

/** Preferences when nothing valid is stored. */
export const DEFAULT_DISPLAY: DisplayPreferences = Object.freeze({ density: 'comfortable', contrast: 'system' })

/** `localStorage` key holding the preferences as JSON. */
export const DISPLAY_STORAGE_KEY = 'ta.display'

/** Body attributes the token sheet reads. */
export const DENSITY_ATTRIBUTE = 'data-ta-density'
/** Document attribute that carries the contrast choice. */
export const CONTRAST_ATTRIBUTE = 'data-ta-contrast'

type ReadableStorage = Pick<Storage, 'getItem'>
type WritableStorage = Pick<Storage, 'setItem'>

/** The browser's storage, or `undefined` where it is absent or blocked. */
function browserStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

/**
 * Read the stored preferences, keeping each field that holds a known value and
 * defaulting the rest, so a stale, hand-edited, or unreadable entry never
 * leaves the interface in an unknown state.
 *
 * @param storage - where to read from; defaults to the browser's.
 * @returns the preferences to apply.
 */
export function readDisplayPreferences(storage: ReadableStorage | undefined = browserStorage()): DisplayPreferences {
  try {
    const raw = storage?.getItem(DISPLAY_STORAGE_KEY)
    if (raw === null || raw === undefined) return DEFAULT_DISPLAY
    const parsed = JSON.parse(raw) as Partial<Record<keyof DisplayPreferences, unknown>> | null
    return {
      density: DENSITIES.find(value => value === parsed?.density) ?? DEFAULT_DISPLAY.density,
      contrast: CONTRASTS.find(value => value === parsed?.contrast) ?? DEFAULT_DISPLAY.contrast,
    }
  } catch {
    return DEFAULT_DISPLAY
  }
}

/**
 * Store the preferences. A blocked or full storage only means the choice does
 * not survive a reload; the interface still follows it for this page.
 *
 * @param preferences - the preferences to keep.
 * @param storage - where to write; defaults to the browser's.
 */
export function writeDisplayPreferences(
  preferences: DisplayPreferences,
  storage: WritableStorage | undefined = browserStorage(),
): void {
  try {
    storage?.setItem(DISPLAY_STORAGE_KEY, JSON.stringify(preferences))
  } catch {
    // Not persisted; applied for this page regardless.
  }
}

/**
 * Project the preferences onto `body`. The stylesheet defaults carry
 * `comfortable` and `system`, so those values remove their attribute.
 *
 * @param body - the document body.
 * @param preferences - the preferences to show.
 */
export function applyDisplayPreferences(body: HTMLElement, preferences: DisplayPreferences): void {
  if (preferences.density === 'comfortable') body.removeAttribute(DENSITY_ATTRIBUTE)
  else body.setAttribute(DENSITY_ATTRIBUTE, preferences.density)
  if (preferences.contrast === 'system') body.removeAttribute(CONTRAST_ATTRIBUTE)
  else body.setAttribute(CONTRAST_ATTRIBUTE, preferences.contrast)
}

/**
 * Remove what {@link applyDisplayPreferences} wrote.
 * @param body - element the preferences were written to.
 */
export function clearDisplayPreferences(body: HTMLElement): void {
  body.removeAttribute(DENSITY_ATTRIBUTE)
  body.removeAttribute(CONTRAST_ATTRIBUTE)
}

/**
 * Statements for the inline bootstrap script: the same read-validate-apply as
 * above, written without imports because it runs before any module loads, so
 * the first paint already has the user's density and contrast.
 *
 * @returns JavaScript statements that rely on `document` only.
 */
export function displayBootStatements(): string {
  return `try {
    const stored = localStorage.getItem(${JSON.stringify(DISPLAY_STORAGE_KEY)})
    const display = stored === null ? null : JSON.parse(stored)
    if (display !== null && (display.density === 'compact' || display.density === 'spacious')) {
      document.body.setAttribute(${JSON.stringify(DENSITY_ATTRIBUTE)}, display.density)
    }
    if (display !== null && (display.contrast === 'normal' || display.contrast === 'high')) {
      document.body.setAttribute(${JSON.stringify(CONTRAST_ATTRIBUTE)}, display.contrast)
    }
  } catch (error) {
    // Unreadable storage leaves the stylesheet defaults.
  }`
}

/** Live display preferences of one page: reads once, then keeps storage, `body`, and listeners in step. */
export interface DisplayController {
  /** The preferences in effect. */
  current(): DisplayPreferences
  /**
   * Switch to new preferences: remember them, show them, and tell the listener.
   * @param next - the preferences to adopt.
   */
  choose(next: DisplayPreferences): void
  /** Remove what the controller put on `body`. */
  dispose(): void
}

/**
 * Start controlling the display preferences of a page.
 *
 * @param body - the document body, or `undefined` where there is no document (Node test runs).
 * @param onChange - told after every choice, with the new preferences.
 * @param storage - where preferences persist; defaults to the browser's.
 * @returns the controller; the stored preferences are already applied.
 */
export function createDisplayController(
  body: HTMLElement | undefined,
  onChange: (preferences: DisplayPreferences) => void,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): DisplayController {
  let preferences = storage === undefined ? readDisplayPreferences() : readDisplayPreferences(storage)
  if (body !== undefined) applyDisplayPreferences(body, preferences)
  return {
    current: () => preferences,
    choose(next) {
      preferences = next
      if (storage === undefined) writeDisplayPreferences(next)
      else writeDisplayPreferences(next, storage)
      if (body !== undefined) applyDisplayPreferences(body, next)
      onChange(next)
    },
    dispose() {
      if (body !== undefined) clearDisplayPreferences(body)
    },
  }
}
