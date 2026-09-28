/**
 * Material Icon Theme file and folder glyphs, served on demand.
 *
 * The tree shows the same icons VS Code's Material Icon Theme does — one per
 * language, tool, filename and folder — instead of a small hand-drawn set. The
 * ~1150 SVGs are static assets served under {@link MATERIAL_ICON_BASE}; a row
 * renders one `<img>`, so the browser fetches and caches only the icons on
 * screen and nothing enters the JavaScript bundle. The name→icon lookup table
 * is one JSON asset fetched once and shared by every icon through a small store;
 * until it arrives, and for anything unmapped, the default file or folder glyph
 * (which the resolver always falls back to) stands in, so no row is ever blank.
 *
 * Material Icon Theme ships a dark and a light rendering; the tree picks the one
 * matching the app theme, which ui-theme signals with `data-ds-dark-theme` on
 * the document body. A single mutation observer, shared by every icon, tracks
 * that flag so a theme switch re-resolves the glyphs in place.
 *
 * Material Icon Theme is MIT-licensed (© Material Extensions); its notice rides
 * the repository's THIRD_PARTY_NOTICES through the `material-icon-theme`
 * dependency the web app declares and its build copies these assets from.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'

/** Root path the icon SVGs and the lookup map are served under. */
export const MATERIAL_ICON_BASE = '/material-icons'

/** The name→icon lookup, reduced to the fields the resolver reads. */
export interface MaterialIconMap {
  /** Default file glyph, when nothing more specific matches. */
  readonly file: string
  /** Default closed-folder glyph. */
  readonly folder: string
  /** Default open-folder glyph. */
  readonly folderExpanded: string
  /** Icon id by file extension (longest match wins). */
  readonly fileExtensions: Readonly<Record<string, string>>
  /** Icon id by exact filename. */
  readonly fileNames: Readonly<Record<string, string>>
  /** Closed-folder icon id by folder name. */
  readonly folderNames: Readonly<Record<string, string>>
  /** Open-folder icon id by folder name. */
  readonly folderNamesExpanded: Readonly<Record<string, string>>
  /** Light-theme overrides for the four maps above. */
  readonly light: {
    readonly fileExtensions: Readonly<Record<string, string>>
    readonly fileNames: Readonly<Record<string, string>>
    readonly folderNames: Readonly<Record<string, string>>
    readonly folderNamesExpanded: Readonly<Record<string, string>>
  }
}

/**
 * The map used before the real one loads and for anything unmapped: it carries
 * only the defaults, so every lookup falls back to the plain file/folder glyph.
 */
export const FALLBACK_MATERIAL_MAP: MaterialIconMap = {
  file: 'file',
  folder: 'folder',
  folderExpanded: 'folder-open',
  fileExtensions: {},
  fileNames: {},
  folderNames: {},
  folderNamesExpanded: {},
  light: { fileExtensions: {}, fileNames: {}, folderNames: {}, folderNamesExpanded: {} },
}

/** What to resolve an icon for. */
export interface MaterialIconQuery {
  /** The entry's basename. */
  readonly name: string
  /** Whether the entry is a directory. */
  readonly directory?: boolean
  /** For a directory, whether it is expanded (open glyph). */
  readonly open?: boolean
  /** Whether the app is in light theme, so light overrides apply. */
  readonly light?: boolean
}

/**
 * Resolve one entry to a Material Icon Theme icon id.
 *
 * A folder matches by name (open or closed) and otherwise takes the default
 * folder glyph. A file matches its exact name first, then its longest known
 * extension, and otherwise takes the default file glyph. Light-theme overrides
 * win over the base map when the theme is light. Matching is case-insensitive.
 * @param map - the loaded lookup, or {@link FALLBACK_MATERIAL_MAP}.
 * @param query - the entry to resolve.
 * @returns the icon id, always one the map can render.
 */
export function resolveMaterialIcon(map: MaterialIconMap, query: MaterialIconQuery): string {
  const name = query.name.toLowerCase()
  const light = query.light === true
  if (query.directory === true) {
    if (query.open === true) {
      return (light ? map.light.folderNamesExpanded[name] : undefined)
        ?? map.folderNamesExpanded[name] ?? map.folderExpanded
    }
    return (light ? map.light.folderNames[name] : undefined) ?? map.folderNames[name] ?? map.folder
  }
  const byName = (light ? map.light.fileNames[name] : undefined) ?? map.fileNames[name]
  if (byName !== undefined) return byName
  const parts = name.split('.')
  for (let i = 1; i < parts.length; i += 1) {
    const ext = parts.slice(i).join('.')
    const byExt = (light ? map.light.fileExtensions[ext] : undefined) ?? map.fileExtensions[ext]
    if (byExt !== undefined) return byExt
  }
  return map.file
}

// ── The shared lookup-map store ──────────────────────────────────────────────

let loadedMap: MaterialIconMap | undefined
let pendingLoad: Promise<void> | undefined
const mapListeners = new Set<() => void>()

/** The loaded map, or `undefined` until it arrives. */
export function getMaterialIconMap(): MaterialIconMap | undefined {
  return loadedMap
}

/** Subscribe to the map becoming available. */
export function subscribeMaterialIconMap(listener: () => void): () => void {
  mapListeners.add(listener)
  return () => { mapListeners.delete(listener) }
}

/**
 * Seed the map directly, without a fetch.
 *
 * An app that already has the table can prime it so the first icons resolve at
 * once; tests use it to render deterministic icons.
 * @param map - the lookup to publish.
 */
export function primeMaterialIconMap(map: MaterialIconMap): void {
  loadedMap = map
  for (const listener of mapListeners) listener()
}

/**
 * Fetch the lookup map once, publishing it to subscribers on success.
 *
 * A second call while one is in flight, or after the map has loaded, does
 * nothing. A missing `fetch`, a non-OK response, or any error leaves the map
 * unset, so the defaults keep standing in and a later mount can retry.
 * @param fetchImpl - the fetch to use; defaults to the global one.
 * @returns a promise that settles when the attempt finishes.
 */
export function ensureMaterialIconMap(fetchImpl: typeof fetch | undefined = globalThis.fetch): Promise<void> {
  if (loadedMap !== undefined) return Promise.resolve()
  if (pendingLoad !== undefined) return pendingLoad
  if (typeof fetchImpl !== 'function') return Promise.resolve()
  pendingLoad = (async () => {
    try {
      const response = await fetchImpl(`${MATERIAL_ICON_BASE}/material-icons.json`)
      if (!response.ok) return
      const map = await response.json() as MaterialIconMap
      loadedMap = map
      for (const listener of mapListeners) listener()
    } catch {
      // Leave the defaults in place; the next tree that mounts retries.
    } finally {
      pendingLoad = undefined
    }
  })()
  return pendingLoad
}

/** The lookup map, fetched on first use, re-rendering when it arrives. */
function useMaterialIconMap(): MaterialIconMap | undefined {
  const map = useSyncExternalStore(subscribeMaterialIconMap, getMaterialIconMap)
  useEffect(() => { void ensureMaterialIconMap() }, [])
  return map
}

// ── The shared dark-theme flag ───────────────────────────────────────────────

const darkListeners = new Set<() => void>()
let darkObserver: MutationObserver | undefined

/** Whether the document is currently in dark theme. */
function getDarkTheme(): boolean {
  return typeof document !== 'undefined' && document.body.hasAttribute('data-ds-dark-theme')
}

/** Subscribe to theme flips, sharing one observer across every icon. */
function subscribeDarkTheme(listener: () => void): () => void {
  darkListeners.add(listener)
  if (darkObserver === undefined && typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    darkObserver = new MutationObserver(() => { for (const l of darkListeners) l() })
    darkObserver.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
  }
  return () => {
    darkListeners.delete(listener)
    if (darkListeners.size === 0 && darkObserver !== undefined) {
      darkObserver.disconnect()
      darkObserver = undefined
    }
  }
}

/** Whether the app is in dark theme, tracking runtime theme switches. */
export function useIsDarkTheme(): boolean {
  return useSyncExternalStore(subscribeDarkTheme, getDarkTheme)
}

/** {@link MaterialFileIcon} props. */
export interface MaterialFileIconProps {
  /** The entry's basename. */
  readonly name: string
  /** Whether the entry is a directory. */
  readonly directory?: boolean
  /** For a directory, whether it is expanded. */
  readonly open?: boolean
  /** The glyph's edge length in pixels. */
  readonly size?: number
  /** Optional class for layout. */
  readonly className?: string | undefined
}

/**
 * One Material Icon Theme glyph for a file or folder, as a served `<img>`.
 * @param props - the entry to draw and its size.
 * @returns the icon image, decorative (the row's text names the entry).
 */
export function MaterialFileIcon({ name, directory = false, open = false, size = 16, className }: MaterialFileIconProps): ReactNode {
  const map = useMaterialIconMap() ?? FALLBACK_MATERIAL_MAP
  const light = !useIsDarkTheme()
  const id = resolveMaterialIcon(map, { name, directory, open, light })
  return (
    <img
      src={`${MATERIAL_ICON_BASE}/${id}.svg`}
      width={size}
      height={size}
      className={className}
      alt=""
      aria-hidden
      draggable={false}
      loading="lazy"
      decoding="async"
      data-material-icon={id}
    />
  )
}
