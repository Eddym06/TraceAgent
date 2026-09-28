// @vitest-environment jsdom
/**
 * The Material Icon Theme glyphs: the pure resolver, the shared lookup-map
 * store (fetch once, prime, subscribe), the shared dark-theme flag, and the
 * `<img>` component. The store is a module singleton, so the store cases run in
 * order — the unloaded paths first, then the successful load that fills it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import {
  FALLBACK_MATERIAL_MAP, MaterialFileIcon, ensureMaterialIconMap, getMaterialIconMap,
  primeMaterialIconMap, resolveMaterialIcon, subscribeMaterialIconMap,
} from '../src/client/material-file-icon.tsx'
import type { MaterialIconMap } from '../src/client/material-file-icon.tsx'

const MAP: MaterialIconMap = {
  file: 'file',
  folder: 'folder',
  folderExpanded: 'folder-open',
  fileExtensions: { ts: 'typescript', 'spec.ts': 'test-ts', env: 'tune' },
  fileNames: { 'readme.md': 'readme', dockerfile: 'docker' },
  folderNames: { src: 'folder-src' },
  folderNamesExpanded: { src: 'folder-src-open' },
  light: {
    fileExtensions: { ts: 'typescript-light' },
    fileNames: { 'readme.md': 'readme-light' },
    folderNames: { src: 'folder-src-light' },
    folderNamesExpanded: { src: 'folder-src-open-light' },
  },
}

afterEach(() => {
  cleanup()
  document.body.removeAttribute('data-ds-dark-theme')
})

// Runs first, while the module's map singleton is still empty, so the component
// takes its fallback-map branch.
describe('MaterialFileIcon before the map loads', () => {
  it('renders the plain fallback glyph until the map arrives', () => {
    const original = globalThis.fetch
    // @ts-expect-error -- forcing the fetch-absent path so no load starts
    delete globalThis.fetch
    try {
      const view = render(<MaterialFileIcon name="main.ts" />)
      expect(view.container.querySelector('img')?.getAttribute('data-material-icon')).toBe('file')
    } finally {
      globalThis.fetch = original
    }
  })
})

describe('resolveMaterialIcon', () => {
  it('resolves a directory by name, open or closed, and defaults otherwise', () => {
    expect(resolveMaterialIcon(MAP, { name: 'src', directory: true })).toBe('folder-src')
    expect(resolveMaterialIcon(MAP, { name: 'src', directory: true, open: true })).toBe('folder-src-open')
    expect(resolveMaterialIcon(MAP, { name: 'nope', directory: true })).toBe('folder')
    expect(resolveMaterialIcon(MAP, { name: 'nope', directory: true, open: true })).toBe('folder-open')
  })

  it('applies light-theme overrides for directories', () => {
    expect(resolveMaterialIcon(MAP, { name: 'src', directory: true, light: true })).toBe('folder-src-light')
    expect(resolveMaterialIcon(MAP, { name: 'src', directory: true, open: true, light: true })).toBe('folder-src-open-light')
  })

  it('resolves a file by exact name, then by longest extension, then defaults', () => {
    expect(resolveMaterialIcon(MAP, { name: 'README.md' })).toBe('readme')
    expect(resolveMaterialIcon(MAP, { name: 'Dockerfile' })).toBe('docker')
    expect(resolveMaterialIcon(MAP, { name: 'app.spec.ts' })).toBe('test-ts')
    expect(resolveMaterialIcon(MAP, { name: 'main.ts' })).toBe('typescript')
    expect(resolveMaterialIcon(MAP, { name: '.env' })).toBe('tune')
    expect(resolveMaterialIcon(MAP, { name: 'plain' })).toBe('file')
    expect(resolveMaterialIcon(MAP, { name: 'unknown.zzz' })).toBe('file')
  })

  it('applies light-theme overrides for files by name and extension', () => {
    expect(resolveMaterialIcon(MAP, { name: 'README.md', light: true })).toBe('readme-light')
    expect(resolveMaterialIcon(MAP, { name: 'main.ts', light: true })).toBe('typescript-light')
  })

  it('falls back to the plain file glyph with the fallback map', () => {
    expect(resolveMaterialIcon(FALLBACK_MATERIAL_MAP, { name: 'main.ts' })).toBe('file')
    expect(resolveMaterialIcon(FALLBACK_MATERIAL_MAP, { name: 'src', directory: true })).toBe('folder')
  })
})

describe('material icon map store', () => {
  it('does nothing without a fetch', async () => {
    const original = globalThis.fetch
    // @ts-expect-error -- forcing the fetch-absent path
    delete globalThis.fetch
    try {
      await ensureMaterialIconMap()
      expect(getMaterialIconMap()).toBeUndefined()
    } finally {
      globalThis.fetch = original
    }
  })

  it('leaves the map unset on a non-OK response', async () => {
    await ensureMaterialIconMap(vi.fn(async () => ({ ok: false } as Response)))
    expect(getMaterialIconMap()).toBeUndefined()
  })

  it('leaves the map unset when the fetch throws', async () => {
    await ensureMaterialIconMap(vi.fn(async () => { throw new Error('offline') }))
    expect(getMaterialIconMap()).toBeUndefined()
  })

  it('fetches once for concurrent callers, then publishes to subscribers', async () => {
    const listener = vi.fn()
    const unsubscribe = subscribeMaterialIconMap(listener)
    let release: ((value: Response) => void) | undefined
    const fetchImpl = vi.fn(() => new Promise<Response>((resolve) => { release = resolve }))
    const p1 = ensureMaterialIconMap(fetchImpl as unknown as typeof fetch)
    const p2 = ensureMaterialIconMap(fetchImpl as unknown as typeof fetch)
    expect(p2).toBe(p1)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    release?.({ ok: true, json: async () => MAP } as unknown as Response)
    await p1
    expect(getMaterialIconMap()).toEqual(MAP)
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('is a no-op once loaded', async () => {
    const fetchImpl = vi.fn()
    await ensureMaterialIconMap(fetchImpl as unknown as typeof fetch)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('notifies live subscribers on prime and stops after unsubscribe', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeMaterialIconMap(listener)
    primeMaterialIconMap({ ...MAP, file: 'file-2' })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(getMaterialIconMap()?.file).toBe('file-2')
    unsubscribe()
    primeMaterialIconMap(MAP)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('MaterialFileIcon', () => {
  it('renders a served <img> for a file, folder, and open folder', () => {
    primeMaterialIconMap(MAP)
    document.body.toggleAttribute('data-ds-dark-theme', true)
    const view = render(
      <>
        <MaterialFileIcon name="README.md" />
        <MaterialFileIcon name="src" directory />
        <MaterialFileIcon name="src" directory open />
        <MaterialFileIcon name="mystery.zzz" size={24} className="c" />
      </>,
    )
    const icons = [...view.container.querySelectorAll('img')].map(img => img.getAttribute('data-material-icon'))
    expect(icons).toEqual(['readme', 'folder-src', 'folder-src-open', 'file'])
    const first = view.container.querySelector('img')!
    expect(first.getAttribute('src')).toBe('/material-icons/readme.svg')
    expect(first.getAttribute('aria-hidden')).toBe('true')
    const last = view.container.querySelectorAll('img')[3]!
    expect(last.getAttribute('width')).toBe('24')
    expect(last.getAttribute('class')).toBe('c')
  })

  it('re-resolves glyphs when the theme flips', async () => {
    primeMaterialIconMap(MAP)
    document.body.toggleAttribute('data-ds-dark-theme', true)
    const view = render(<MaterialFileIcon name="main.ts" />)
    expect(view.container.querySelector('img')?.getAttribute('data-material-icon')).toBe('typescript')
    // The observer delivers on a task, so flush it inside act before asserting.
    await act(async () => {
      document.body.toggleAttribute('data-ds-dark-theme', false)
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(view.container.querySelector('img')?.getAttribute('data-material-icon')).toBe('typescript-light')
    view.unmount()
    // The shared observer is released once the last icon unmounts.
    act(() => { document.body.toggleAttribute('data-ds-dark-theme', true) })
  })

  it('resolves without a MutationObserver present', () => {
    primeMaterialIconMap(MAP)
    const original = globalThis.MutationObserver
    // @ts-expect-error -- forcing the observer-absent branch
    delete globalThis.MutationObserver
    try {
      const view = render(<MaterialFileIcon name="main.ts" />)
      expect(view.container.querySelector('img')?.getAttribute('data-material-icon')).toBeTypeOf('string')
    } finally {
      globalThis.MutationObserver = original
    }
  })
})
