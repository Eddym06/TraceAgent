/**
 * Perception: turns the per-frame DOM distillations into one indexed page
 * view, renders it as compact text, and computes what changed between two
 * views so an action can report a small delta instead of the whole page.
 * @module @eddym06/traceagent-tool-browser/src/observe
 */

import type { ElementHandle, Frame } from 'playwright-core'

/** One interactive element, with its box in top-level viewport coordinates. */
export interface Elem {
  readonly id: number
  readonly frame: Frame
  /** The number the page script knows the element by. */
  readonly uid: number
  readonly role: string
  readonly name: string
  readonly hint?: string
  readonly tag: string
  readonly type?: string
  readonly value?: string
  readonly href?: string
  readonly checked?: boolean
  readonly disabled?: boolean
  readonly required?: boolean
  readonly readOnly?: boolean
  readonly expanded?: boolean
  readonly selected?: boolean
  readonly focused?: boolean
  readonly options?: readonly string[]
  readonly optionCount?: number
  readonly scroll?: { readonly top: number; readonly height: number; readonly client: number }
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  readonly inView: boolean
  /** Identity that survives a re-render: what the element is, not where. */
  readonly fingerprint: string
}

/** One entry of the distilled page, in document order. */
export type Item =
  | { readonly k: 'e'; readonly e: Elem }
  | { readonly k: 'h'; readonly level: number; readonly text: string; readonly y: number; readonly v: boolean }
  | { readonly k: 't'; readonly text: string; readonly y: number; readonly v: boolean }
  | { readonly k: 'g'; readonly name: string; readonly y: number; readonly v: boolean }
  | { readonly k: 'f'; readonly start: boolean; readonly label: string; readonly y: number; readonly v: boolean }

/** A whole-page view. */
export interface Observation {
  readonly url: string
  readonly title: string
  readonly vw: number
  readonly vh: number
  readonly sx: number
  readonly sy: number
  readonly sw: number
  readonly sh: number
  readonly modal: boolean
  readonly truncated: boolean
  readonly items: readonly Item[]
  readonly elems: ReadonlyMap<number, Elem>
  readonly focusId: number | undefined
}

interface RawItem {
  k: 'e' | 'h' | 't' | 'g' | 'f'
  i?: number
  r?: string
  n?: string
  a?: string
  tag?: string
  type?: string
  val?: string
  href?: string
  chk?: boolean
  dis?: boolean
  req?: boolean
  ro?: boolean
  exp?: boolean
  sel?: boolean
  foc?: boolean
  opts?: string[]
  optc?: number
  sy?: number
  sh?: number
  ch?: number
  x?: number
  y?: number
  w?: number
  h?: number
  v?: boolean
  l?: number
  t?: string
  src?: string
}

interface RawSnapshot {
  url: string
  title: string
  vw: number
  vh: number
  sx: number
  sy: number
  sw: number
  sh: number
  items: RawItem[]
  focus: number
  modal: boolean
  truncated: boolean
}

const FRAME_STRIDE = 1000
const MAX_FRAMES = 6
const MAX_FRAME_DEPTH = 3

/** Per-tab stable base numbers so an element in a child frame keeps its id. */
export type FrameBases = WeakMap<Frame, number>

function baseFor(frame: Frame, bases: FrameBases, counter: { next: number }): number {
  let base = bases.get(frame)
  if (base === undefined) { base = counter.next * FRAME_STRIDE; counter.next += 1; bases.set(frame, base) }
  return base
}

function rawToElem(raw: RawItem, frame: Frame, base: number, dx: number, dy: number, vw: number, vh: number): Elem {
  const x = (raw.x ?? 0) + dx
  const y = (raw.y ?? 0) + dy
  const w = raw.w ?? 0
  const h = raw.h ?? 0
  const inView = y + h > 0 && y < vh && x + w > 0 && x < vw
  const role = raw.r ?? 'clickable'
  const name = raw.n ?? ''
  return {
    id: base + (raw.i ?? 0),
    frame,
    uid: raw.i ?? 0,
    role,
    name,
    ...raw.a === undefined ? {} : { hint: raw.a },
    tag: raw.tag ?? '',
    ...raw.type === undefined ? {} : { type: raw.type },
    ...raw.val === undefined ? {} : { value: raw.val },
    ...raw.href === undefined ? {} : { href: raw.href },
    ...raw.chk === true ? { checked: true } : {},
    ...raw.dis === true ? { disabled: true } : {},
    ...raw.req === true ? { required: true } : {},
    ...raw.ro === true ? { readOnly: true } : {},
    ...raw.exp === undefined ? {} : { expanded: raw.exp },
    ...raw.sel === true ? { selected: true } : {},
    ...raw.foc === true ? { focused: true } : {},
    ...raw.opts === undefined ? {} : { options: raw.opts },
    ...raw.optc === undefined ? {} : { optionCount: raw.optc },
    ...raw.sy === undefined ? {} : { scroll: { top: raw.sy, height: raw.sh ?? 0, client: raw.ch ?? 0 } },
    box: { x, y, w, h },
    inView,
    fingerprint: `${role}|${name || (raw.a ?? '')}|${raw.tag ?? ''}|${raw.href ?? ''}|${raw.type ?? ''}`,
  }
}

/**
 * Distill every frame of a page into one observation.
 * @param main - the tab's main frame.
 * @param bases - the tab's stable frame numbering.
 * @param counter - shared frame counter for `bases`.
 * @returns the merged observation, or undefined when the page script is not there yet.
 */
export async function collect(main: Frame, bases: FrameBases, counter: { next: number }): Promise<Observation | undefined> {
  const top = await main.evaluate('window.__ta ? window.__ta.snapshot({}) : null').catch(() => null) as RawSnapshot | null
  if (top === null) return undefined
  const items: Item[] = []
  const elems = new Map<number, Elem>()
  let focusId: number | undefined
  let modal = top.modal
  let frames = 0

  const merge = async (frame: Frame, snap: RawSnapshot, base: number, dx: number, dy: number, depth: number): Promise<void> => {
    if (snap.focus > 0) focusId = base + snap.focus
    if (snap.modal) modal = true
    for (const raw of snap.items) {
      const v = raw.v === true
      if (raw.k === 'e') {
        const elem = rawToElem(raw, frame, base, dx, dy, top.vw, top.vh)
        elems.set(elem.id, elem)
        items.push({ k: 'e', e: elem })
      } else if (raw.k === 'h') items.push({ k: 'h', level: raw.l ?? 2, text: raw.t ?? '', y: (raw.y ?? 0) + dy, v: v && dy + (raw.y ?? 0) < top.vh })
      else if (raw.k === 't') items.push({ k: 't', text: raw.t ?? '', y: (raw.y ?? 0) + dy, v: v && dy + (raw.y ?? 0) < top.vh })
      else if (raw.k === 'g') items.push({ k: 'g', name: raw.n ?? '', y: (raw.y ?? 0) + dy, v })
      else if (depth < MAX_FRAME_DEPTH && frames < MAX_FRAMES) {
        const handle = await frame.evaluateHandle(`window.__ta.resolve(${String(raw.i)})`).catch(() => null)
        const element = (handle === null ? null : handle.asElement()) as ElementHandle | null
        const child = element === null ? null : await element.contentFrame().catch(() => null)
        if (child === null) continue
        const childSnap = await child.evaluate('window.__ta ? window.__ta.snapshot({}) : null').catch(() => null) as RawSnapshot | null
        if (childSnap === null) continue
        frames += 1
        const label = [raw.n, raw.src].filter(Boolean).join(' ')
        items.push({ k: 'f', start: true, label, y: (raw.y ?? 0) + dy, v })
        await merge(child, childSnap, baseFor(child, bases, counter), dx + (raw.x ?? 0), dy + (raw.y ?? 0), depth + 1)
        items.push({ k: 'f', start: false, label, y: (raw.y ?? 0) + dy, v })
      }
    }
  }

  await merge(main, top, 0, 0, 0, 0)
  return {
    url: top.url, title: top.title, vw: top.vw, vh: top.vh, sx: top.sx, sy: top.sy, sw: top.sw, sh: top.sh,
    modal, truncated: top.truncated, items, elems, focusId,
  }
}

const q = (text: string): string => `"${text.replace(/"/g, '\\"')}"`

/**
 * One element as a single line.
 * @param e - the element.
 * @param fresh - mark it as new since the previous view.
 * @returns for example `[12] textbox "Search" = "abc"`.
 */
export function elemLine(e: Elem, fresh = false): string {
  const parts: string[] = [`${fresh ? '*' : ''}[${String(e.id)}] ${e.role}`]
  if (e.name !== '') parts.push(q(e.name))
  else if (e.hint !== undefined) parts.push(`(${e.hint})`)
  if (e.type !== undefined && e.role !== 'checkbox' && e.role !== 'radio' && e.role !== 'button') parts.push(`type=${e.type}`)
  if (e.value !== undefined && e.role !== 'button' && e.role !== 'link') parts.push(`= ${q(e.value)}`)
  if (e.role === 'checkbox' || e.role === 'radio' || e.role === 'switch') parts.push(e.checked === true ? '[checked]' : '[unchecked]')
  if (e.options !== undefined) {
    const extra = (e.optionCount ?? e.options.length) - e.options.length
    parts.push(`{${e.options.join('|')}${extra > 0 ? `|+${String(extra)} more` : ''}}`)
  }
  if (e.scroll !== undefined) parts.push(`${String(e.scroll.top)}/${String(Math.max(0, e.scroll.height - e.scroll.client))}px`)
  const flags: string[] = []
  if (e.disabled === true) flags.push('disabled')
  if (e.required === true) flags.push('required')
  if (e.readOnly === true) flags.push('readonly')
  if (e.expanded === true) flags.push('expanded')
  if (e.expanded === false) flags.push('collapsed')
  if (e.selected === true) flags.push('selected')
  if (e.focused === true) flags.push('focused')
  if (flags.length > 0) parts.push(`(${flags.join(', ')})`)
  if (e.href !== undefined) parts.push(`→ ${e.href}`)
  return parts.join(' ')
}

/** How much of the page to print. */
export type Scope = 'viewport' | 'page'

/** Rendering knobs. */
export interface RenderOptions {
  readonly scope: Scope
  readonly maxChars: number
  /** Ids to mark with `*` as new. */
  readonly fresh?: ReadonlySet<number>
}

/**
 * Render an observation as text: headings, landmarks and text for context,
 * indexed lines for everything that can be acted on, plus what lies off-screen.
 * @param obs - the observation.
 * @param options - scope and size.
 * @returns the page body lines, without the header.
 */
export function renderBody(obs: Observation, options: RenderOptions): string {
  const inScope = (item: Item): boolean => {
    if (options.scope === 'page') return true
    return item.k === 'e' ? item.e.inView || item.e.role === 'scrollable' && item.e.box.y < obs.vh : item.v
  }
  const lines: Array<{ text: string; kind: 'e' | 'h' | 'g' | 't' | 'f' }> = []
  let depth = 0
  for (const item of obs.items) {
    if (!inScope(item)) continue
    const pad = '  '.repeat(depth)
    if (item.k === 'e') lines.push({ text: pad + elemLine(item.e, options.fresh?.has(item.e.id) === true), kind: 'e' })
    else if (item.k === 'h') lines.push({ text: `${pad}${'#'.repeat(Math.min(6, item.level))} ${item.text}`, kind: 'h' })
    else if (item.k === 'g') lines.push({ text: `${pad}── ${item.name}`, kind: 'g' })
    else if (item.k === 't') lines.push({ text: pad + item.text, kind: 't' })
    else if (item.start) { lines.push({ text: `${pad}┌ frame ${item.label}`.trimEnd(), kind: 'f' }); depth += 1 }
    else { depth = Math.max(0, depth - 1); lines.push({ text: `${'  '.repeat(depth)}└ end frame`, kind: 'f' }) }
  }

  let total = lines.reduce((sum, line) => sum + line.text.length + 1, 0)
  let omitted = 0
  if (total > options.maxChars) {
    for (let i = lines.length - 1; i >= 0 && total > options.maxChars; i--) {
      const line = lines[i]
      if (line === undefined || line.kind !== 't') continue
      total -= line.text.length + 1
      lines.splice(i, 1)
      omitted += 1
    }
  }
  const out = lines.map(line => line.text)
  if (omitted > 0) out.push(`(${String(omitted)} text lines omitted for size; browser_extract reads the full text)`)
  if (total > options.maxChars) out.push('(view cut for size; use scope "viewport" or scroll)')

  if (options.scope === 'viewport') {
    let above = 0
    let below = 0
    const headsBelow: string[] = []
    const headsAbove: string[] = []
    for (const item of obs.items) {
      if (inScope(item)) continue
      if (item.k === 'e') { if (item.e.box.y + item.e.box.h <= 0) above += 1; else below += 1 }
      else if (item.k === 'h') {
        if (item.y < 0) headsAbove.push(item.text)
        else headsBelow.push(item.text)
      }
    }
    if (above > 0) out.push(`↑ ${String(above)} more interactive elements above${headsAbove.length > 0 ? `; headings: ${headsAbove.slice(-5).map(q).join(', ')}` : ''}`)
    if (below > 0 || headsBelow.length > 0) out.push(`↓ ${String(below)} more interactive elements below${headsBelow.length > 0 ? `; headings: ${headsBelow.slice(0, 6).map(q).join(', ')}` : ''}`)
  }
  return out.join('\n')
}

/**
 * The page header a model reads first.
 * @param obs - the observation.
 * @param tabs - open tab count and the active tab number (1-based).
 * @returns header lines.
 */
export function renderHeader(obs: Observation, tabs: { count: number; active: number }): string {
  const maxScroll = Math.max(1, obs.sh - obs.vh)
  const pageNo = Math.floor(obs.sy / Math.max(1, obs.vh)) + 1
  const pages = Math.max(1, Math.ceil(obs.sh / Math.max(1, obs.vh)))
  const lines = [
    `Title: ${obs.title === '' ? '(none)' : obs.title}`,
    `URL: ${obs.url}`,
    `Viewport ${String(obs.vw)}x${String(obs.vh)} · scroll ${String(Math.round((obs.sy / maxScroll) * 100))}% (screen ${String(pageNo)} of ${String(pages)})${tabs.count > 1 ? ` · tab ${String(tabs.active)} of ${String(tabs.count)}` : ''}`,
  ]
  if (obs.modal) lines.push('A dialog is open: elements behind it cannot be used until it is closed.')
  if (obs.truncated) lines.push('The page is very large; the view is partial.')
  return lines.join('\n')
}

/** What the previous view held, kept per tab to compute deltas. */
export interface Memory {
  readonly url: string
  readonly fingerprints: ReadonlyMap<string, number>
  readonly texts: ReadonlyMap<string, number>
  /** State of each element whose fingerprint occurs once, keyed by fingerprint. */
  readonly states: ReadonlyMap<string, string>
}

/**
 * The parts of an element that an action can change while the element stays the same one.
 * @param e - the element.
 * @returns a comparable state key.
 */
export function stateOf(e: Elem): string {
  return [
    e.value ?? '',
    e.checked === true ? 'checked' : '',
    e.expanded === undefined ? '' : e.expanded ? 'expanded' : 'collapsed',
    e.selected === true ? 'selected' : '',
    e.disabled === true ? 'disabled' : '',
  ].join('|')
}

function uniqueStates(elems: Iterable<Elem>, counts: ReadonlyMap<string, number>): Map<string, string> {
  const states = new Map<string, string>()
  for (const e of elems) if (counts.get(e.fingerprint) === 1) states.set(e.fingerprint, stateOf(e))
  return states
}

function countMap(values: Iterable<string>): Map<string, number> {
  const map = new Map<string, number>()
  for (const value of values) map.set(value, (map.get(value) ?? 0) + 1)
  return map
}

/**
 * Snapshot what a later view will be compared against.
 * @param obs - the observation just shown.
 * @returns the memory.
 */
export function remember(obs: Observation): Memory {
  const fingerprints = countMap([...obs.elems.values()].map(e => e.fingerprint))
  const texts = countMap(obs.items.flatMap(item => item.k === 't' || item.k === 'h' ? [item.text] : []))
  return { url: obs.url, fingerprints, texts, states: uniqueStates(obs.elems.values(), fingerprints) }
}

/** The difference between two views of one page. */
export interface Delta {
  readonly freshIds: ReadonlySet<number>
  readonly added: readonly Elem[]
  /** Elements present before and now whose value, checked, expanded, selected or disabled state changed. */
  readonly changed: readonly Elem[]
  readonly newText: readonly string[]
  readonly goneNames: readonly string[]
  readonly goneCount: number
  /** True when so much changed that the full view is the better report. */
  readonly major: boolean
}

/**
 * Compare a view with the memory of the previous one.
 * @param obs - the current observation.
 * @param prev - memory of the earlier observation; undefined means everything is new.
 * @returns the delta.
 */
export function diff(obs: Observation, prev: Memory | undefined): Delta {
  if (prev === undefined || prev.url !== obs.url) {
    return { freshIds: new Set(), added: [], changed: [], newText: [], goneNames: [], goneCount: 0, major: true }
  }
  const seen = new Map<string, number>()
  const freshIds = new Set<number>()
  const added: Elem[] = []
  for (const elem of obs.elems.values()) {
    const used = (seen.get(elem.fingerprint) ?? 0) + 1
    seen.set(elem.fingerprint, used)
    if (used > (prev.fingerprints.get(elem.fingerprint) ?? 0)) { freshIds.add(elem.id); added.push(elem) }
  }
  const textSeen = new Map<string, number>()
  const newText: string[] = []
  for (const item of obs.items) {
    if (item.k !== 't' && item.k !== 'h') continue
    const used = (textSeen.get(item.text) ?? 0) + 1
    textSeen.set(item.text, used)
    if (used > (prev.texts.get(item.text) ?? 0) && item.v) newText.push(item.text)
  }
  const goneNames: string[] = []
  let goneCount = 0
  const now = countMap([...obs.elems.values()].map(e => e.fingerprint))
  for (const [fp, count] of prev.fingerprints) {
    const missing = count - (now.get(fp) ?? 0)
    if (missing > 0) { goneCount += missing; const name = fp.split('|')[1]; if (name !== undefined && name !== '' && goneNames.length < 4) goneNames.push(name) }
  }
  const changed: Elem[] = []
  for (const elem of obs.elems.values()) {
    if (now.get(elem.fingerprint) !== 1) continue
    const before = prev.states.get(elem.fingerprint)
    if (before !== undefined && before !== stateOf(elem)) changed.push(elem)
  }
  const total = Math.max(1, obs.elems.size)
  return { freshIds, added, changed, newText, goneNames, goneCount, major: added.length / total > 0.5 && total > 6 }
}

/**
 * Render a delta as a few lines.
 * @param delta - the comparison.
 * @returns the report, or a short "no visible change" line.
 */
export function renderDelta(delta: Delta): string {
  const out: string[] = []
  const visibleAdded = delta.added.filter(e => e.inView)
  const offscreenAdded = delta.added.length - visibleAdded.length
  if (visibleAdded.length > 0) {
    out.push(`New on screen (${String(visibleAdded.length)}):`)
    for (const e of visibleAdded.slice(0, 25)) out.push(`  ${elemLine(e, true)}`)
    if (visibleAdded.length > 25) out.push(`  … and ${String(visibleAdded.length - 25)} more`)
  }
  if (offscreenAdded > 0) out.push(`${String(offscreenAdded)} new elements off screen.`)
  if (delta.changed.length > 0) {
    out.push(`Changed (${String(delta.changed.length)}):`)
    for (const e of delta.changed.slice(0, 15)) out.push(`  ${elemLine(e)}`)
    if (delta.changed.length > 15) out.push(`  … and ${String(delta.changed.length - 15)} more`)
  }
  if (delta.newText.length > 0) {
    out.push('New text:')
    for (const t of delta.newText.slice(0, 10)) out.push(`  ${t.length > 200 ? `${t.slice(0, 199)}…` : t}`)
  }
  if (delta.goneCount > 0) out.push(`Gone: ${String(delta.goneCount)} elements${delta.goneNames.length > 0 ? ` (${delta.goneNames.map(q).join(', ')})` : ''}.`)
  return out.length === 0 ? 'No visible change on the page.' : out.join('\n')
}
