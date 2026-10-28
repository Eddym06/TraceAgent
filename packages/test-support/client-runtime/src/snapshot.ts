/**
 * DOM snapshot hygiene: a vitest snapshot serializer that keeps `.snap`
 * files structural. Two normalizations, both on a clone (the live DOM is
 * untouched, so class/tag queries keep working):
 *
 * - CSS-module scoped class names (`_frame_334d2d`, this repo's
 *   `_[local]_[hash]` shape) fold back to their semantic local (`frame`), so
 *   CSS edits do not churn snapshots.
 * - `<svg>` internals collapse to a `data-content` fingerprint on the svg
 *   element: path geometry is print noise, but the fingerprint still flips
 *   when an icon's artwork actually changes. Ids that `useId` generated are
 *   renumbered first, because their value counts the components rendered before
 *   them in the process and would otherwise make a fingerprint depend on test order.
 */
import { expect } from 'vitest'
import type { SnapshotSerializer } from 'vitest'

/** One scoped class token: `_<local>_<hash>` (local may itself contain underscores). */
const SCOPED_CLASS = /^_(.+)_[a-z0-9]+$/

/** Fold scoped tokens in one class attribute value; foreign tokens pass through. */
function normalizeClassValue(value: string): string {
  return value
    .split(/\s+/)
    .filter(token => token !== '')
    .map(token => token.replace(SCOPED_CLASS, '$1'))
    .join(' ')
}

/** Ids generated for an svg's internals: the glyph's `tg…` prefix and React's raw `:r…:` form. */
const GENERATED_ID = /\btg[0-9a-z]+(?=-)|:r[0-9a-z]+:/g

/** Renumber generated ids by order of first appearance, so equal markup fingerprints equally. */
function stableIds(markup: string): string {
  const seen = new Map<string, string>()
  return markup.replace(GENERATED_ID, (id) => {
    let stable = seen.get(id)
    if (stable === undefined) {
      stable = id.startsWith(':') ? `:r${seen.size}:` : `tg${seen.size}`
      seen.set(id, stable)
    }
    return stable
  })
}

/**
 * Where an embedded image lives. The same picture is a `blob:` URL (with a random id)
 * in one environment and an inline `data:` URI in another, so neither belongs in a fingerprint.
 */
const IMAGE_ADDRESS = /blob:[^"'\s)]+|data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+/g

/**
 * FNV-1a 32-bit over the svg markup: deterministic, dependency-free fingerprint.
 * @param rawMarkup - the svg's inner markup.
 * @returns eight hex digits that depend on the artwork, not on generated ids or image addresses.
 */
export function svgFingerprint(rawMarkup: string): string {
  const markup = stableIds(rawMarkup).replace(IMAGE_ADDRESS, 'image:')
  let hash = 0x811c9dc5
  for (let i = 0; i < markup.length; i++) {
    hash ^= markup.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** svg elements of a subtree, the root included when it is one. */
function svgsOf(root: Element): Element[] {
  const svgs: Element[] = [...root.querySelectorAll('svg')]
  if (root.tagName.toLowerCase() === 'svg') svgs.unshift(root)
  return svgs
}

/** Whether serializing this subtree needs a normalized clone. */
function needsNormalization(root: Element): boolean {
  const scoped = [root, ...root.querySelectorAll('[class]')].some((el) => {
    const value = el.getAttribute('class')
    return value !== null && value.split(/\s+/).some(token => SCOPED_CLASS.test(token))
  })
  return scoped || svgsOf(root).some(svg => svg.childNodes.length > 0)
}

/**
 * The serializer plugin. Matches DOM elements whose subtree carries a scoped
 * class or svg internals; serializes a normalized clone, which no longer
 * matches, so printing falls through to the built-in DOM element serializer.
 */
export const domSnapshotSerializer: SnapshotSerializer = {
  test(value: unknown): boolean {
    return typeof Element !== 'undefined' && value instanceof Element && needsNormalization(value)
  },
  serialize(value, config, indentation, depth, refs, printer): string {
    const clone = (value as Element).cloneNode(true) as Element
    for (const el of [clone, ...clone.querySelectorAll('[class]')]) {
      const raw = el.getAttribute('class')
      if (raw !== null) el.setAttribute('class', normalizeClassValue(raw))
    }
    for (const svg of svgsOf(clone)) {
      if (svg.childNodes.length === 0) continue
      svg.setAttribute('data-content', svgFingerprint(svg.innerHTML))
      svg.replaceChildren()
    }
    return printer(clone, config, indentation, depth, refs)
  },
}

let registered = false

/**
 * Register {@link domSnapshotSerializer} with vitest's expect (idempotent).
 * SlotTestRuntime.create() calls this; specs that snapshot DOM outside the
 * runtime import and call it themselves.
 */
export function registerDomSnapshotSerializer(): void {
  if (registered) return
  registered = true
  expect.addSnapshotSerializer(domSnapshotSerializer)
}
