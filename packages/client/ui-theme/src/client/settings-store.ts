/**
 * Appearance and font-size row slot stores: mirrors of the theme service
 * snapshot. The plugin's apply-world change listener is the only writer; the
 * row components read via props.useStore.
 */
import { defineStore, type EngineStoreHandle } from '@eddym06/traceagent-client-store'
import { DEFAULT_DISPLAY, type Contrast, type Density } from '../display-preferences.ts'
import { DEFAULT_FONT_SIZE, type ThemePreference } from '../theme-settings.ts'

/** Store state mirrored from the theme snapshot. */
export interface AppearanceRowState {
  /** Persisted preference (selection state reads this, never the resolved active theme). */
  preference: ThemePreference
  /** Service revision; -1 until first sync so revision 0 lands as a change. */
  revision: number
}

/** Declared action shape giving the exported factory a stable return type. */
type AppearanceRowActions = {
  sync: (draft: AppearanceRowState, preference: ThemePreference, revision: number) => void
}

/**
 * Declares the Appearance row state and write surface.
 * @returns the store handle.
 */
export function createAppearanceRowStore(): EngineStoreHandle<AppearanceRowState, AppearanceRowActions> {
  return defineStore({
    init: (): AppearanceRowState => ({ preference: 'system', revision: -1 }),
    actions: {
      sync: (d, preference: ThemePreference, revision: number) => {
        if (revision <= d.revision) return
        d.preference = preference
        d.revision = revision
      },
    },
  })
}

/** Store state mirrored from the theme snapshot's font size. */
export interface FontSizeRowState {
  /** Persisted content font size in px. */
  fontSize: number
  /** Service revision; -1 until first sync so revision 0 lands as a change. */
  revision: number
}

/** Declared action shape giving the exported factory a stable return type. */
type FontSizeRowActions = {
  sync: (draft: FontSizeRowState, fontSize: number, revision: number) => void
}

/**
 * Declares the font-size row state and write surface.
 * @returns the store handle.
 */
export function createFontSizeRowStore(): EngineStoreHandle<FontSizeRowState, FontSizeRowActions> {
  return defineStore({
    init: (): FontSizeRowState => ({ fontSize: DEFAULT_FONT_SIZE, revision: -1 }),
    actions: {
      sync: (d, fontSize: number, revision: number) => {
        if (revision <= d.revision) return
        d.fontSize = fontSize
        d.revision = revision
      },
    },
  })
}

/** Store state mirrored from this browser's display preferences. */
export interface DisplayRowState {
  /** Interface density in effect. */
  density: Density
  /** Contrast mode in effect. */
  contrast: Contrast
}

/** Declared action shape giving the exported factory a stable return type. */
type DisplayRowActions = {
  sync: (draft: DisplayRowState, density: Density, contrast: Contrast) => void
}

/**
 * Declares the display row state and write surface.
 * @returns the store handle.
 */
export function createDisplayRowStore(): EngineStoreHandle<DisplayRowState, DisplayRowActions> {
  return defineStore({
    init: (): DisplayRowState => ({ density: DEFAULT_DISPLAY.density, contrast: DEFAULT_DISPLAY.contrast }),
    actions: {
      sync: (d, density: Density, contrast: Contrast) => {
        d.density = density
        d.contrast = contrast
      },
    },
  })
}
