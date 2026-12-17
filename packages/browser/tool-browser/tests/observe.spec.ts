import type { Frame } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import type { Elem, Item, Observation } from '../src/observe.ts'
import { collect, diff, elemLine, remember, renderBody, renderDelta, renderHeader } from '../src/observe.ts'

const frame = {} as Frame

function elem(id: number, patch: Partial<Elem> = {}): Elem {
  const role = patch.role ?? 'button'
  const name = patch.name ?? `Item ${String(id)}`
  return {
    id, frame, uid: id, role, name, tag: 'button',
    box: { x: 0, y: id * 10, w: 50, h: 10 }, inView: true,
    fingerprint: `${role}|${name}|button||`,
    ...patch,
  }
}

function obs(items: readonly Item[], patch: Partial<Observation> = {}): Observation {
  const elems = new Map<number, Elem>()
  for (const item of items) if (item.k === 'e') elems.set(item.e.id, item.e)
  return {
    url: 'http://site.test/', title: 'Site', vw: 1000, vh: 800, sx: 0, sy: 0, sw: 1000, sh: 800,
    modal: false, truncated: false, items, elems, focusId: undefined,
    ...patch,
  }
}

const e = (elemValue: Elem): Item => ({ k: 'e', e: elemValue })
const t = (text: string, v = true, y = 0): Item => ({ k: 't', text, y, v })
const h = (text: string, level = 2, v = true, y = 0): Item => ({ k: 'h', level, text, y, v })

describe('elemLine', () => {
  it('prints id, role and quoted name, escaping quotes', () => {
    expect(elemLine(elem(3, { name: 'Say "hi"' }))).toBe('[3] button "Say \\"hi\\""')
    expect(elemLine(elem(3), true)).toBe('*[3] button "Item 3"')
  })

  it('falls back to the hint when the element has no name', () => {
    expect(elemLine(elem(1, { name: '', hint: 'icon' }))).toBe('[1] button (icon)')
    expect(elemLine(elem(1, { name: '' }))).toBe('[1] button')
  })

  it('shows type and value for fields but not for buttons and links', () => {
    expect(elemLine(elem(2, { role: 'textbox', name: 'Q', type: 'search', value: 'abc' }))).toBe('[2] textbox "Q" type=search = "abc"')
    expect(elemLine(elem(2, { role: 'button', type: 'submit', value: 'go' }))).toBe('[2] button "Item 2"')
    expect(elemLine(elem(2, { role: 'link', value: 'go', href: '/a' }))).toBe('[2] link "Item 2" → /a')
    expect(elemLine(elem(2, { role: 'checkbox', type: 'checkbox' }))).toBe('[2] checkbox "Item 2" [unchecked]')
    expect(elemLine(elem(2, { role: 'radio', type: 'radio' }))).toBe('[2] radio "Item 2" [unchecked]')
  })

  it('prints checked state for checkbox, radio and switch', () => {
    expect(elemLine(elem(2, { role: 'switch', checked: true }))).toBe('[2] switch "Item 2" [checked]')
    expect(elemLine(elem(2, { role: 'radio', checked: false }))).toBe('[2] radio "Item 2" [unchecked]')
  })

  it('lists options and how many were left out', () => {
    expect(elemLine(elem(4, { role: 'combobox', options: ['a', 'b'] }))).toBe('[4] combobox "Item 4" {a|b}')
    expect(elemLine(elem(4, { role: 'combobox', options: ['a', 'b'], optionCount: 10 }))).toBe('[4] combobox "Item 4" {a|b|+8 more}')
  })

  it('prints scroll position and every state flag', () => {
    const line = elemLine(elem(5, {
      role: 'scrollable', scroll: { top: 40, height: 500, client: 100 },
      disabled: true, required: true, readOnly: true, expanded: true, selected: true, focused: true,
    }))
    expect(line).toBe('[5] scrollable "Item 5" 40/400px (disabled, required, readonly, expanded, selected, focused)')
    expect(elemLine(elem(5, { expanded: false, scroll: { top: 0, height: 10, client: 100 } }))).toBe('[5] button "Item 5" 0/0px (collapsed)')
  })
})

describe('renderBody', () => {
  it('renders headings, groups, text and indexed elements in order', () => {
    const items: Item[] = [
      h('Title', 1), { k: 'g', name: 'nav', y: 0, v: true }, t('Welcome'),
      e(elem(1, { fingerprint: 'x' })), h('Deep', 9),
    ]
    expect(renderBody(obs(items), { scope: 'page', maxChars: 10_000 })).toBe(
      ['# Title', '── nav', 'Welcome', '[1] button "Item 1"', '###### Deep'].join('\n'),
    )
  })

  it('marks fresh ids with a star', () => {
    const body = renderBody(obs([e(elem(1)), e(elem(2))]), { scope: 'page', maxChars: 1000, fresh: new Set([2]) })
    expect(body).toBe('[1] button "Item 1"\n*[2] button "Item 2"')
  })

  it('indents frame contents and closes the frame', () => {
    const items: Item[] = [
      { k: 'f', start: true, label: 'pay', y: 0, v: true }, e(elem(1)),
      { k: 'f', start: true, label: '', y: 0, v: true }, t('inner'),
      { k: 'f', start: false, label: '', y: 0, v: true }, { k: 'f', start: false, label: 'pay', y: 0, v: true },
      { k: 'f', start: false, label: 'stray', y: 0, v: true },
    ]
    expect(renderBody(obs(items), { scope: 'page', maxChars: 1000 })).toBe(
      ['┌ frame pay', '  [1] button "Item 1"', '  ┌ frame', '    inner', '  └ end frame', '└ end frame', '└ end frame'].join('\n'),
    )
  })

  it('in viewport scope keeps visible items and a scrollable that starts on screen', () => {
    const items: Item[] = [
      t('shown'), t('hidden', false), e(elem(1)), e(elem(2, { inView: false })),
      e(elem(3, { role: 'scrollable', inView: false, box: { x: 0, y: 100, w: 5, h: 5 } })),
      e(elem(4, { role: 'scrollable', inView: false, box: { x: 0, y: 900, w: 5, h: 5 } })),
    ]
    const body = renderBody(obs(items), { scope: 'viewport', maxChars: 1000 })
    expect(body).toContain('shown')
    expect(body).not.toContain('hidden')
    expect(body).toContain('[1]')
    expect(body).not.toContain('[2]')
    expect(body).toContain('[3]')
    expect(body).not.toContain('[4]')
  })

  it('reports interactive elements above and below with nearby headings', () => {
    const items: Item[] = [
      h('Top A', 2, false, -300), h('Top B', 2, false, -200),
      e(elem(1, { inView: false, box: { x: 0, y: -50, w: 5, h: 10 } })),
      e(elem(2)),
      e(elem(3, { inView: false, box: { x: 0, y: 900, w: 5, h: 5 } })),
      h('Later', 2, false, 900),
    ]
    const lines = renderBody(obs(items), { scope: 'viewport', maxChars: 1000 }).split('\n')
    expect(lines).toContain('↑ 1 more interactive elements above; headings: "Top A", "Top B"')
    expect(lines).toContain('↓ 1 more interactive elements below; headings: "Later"')
  })

  it('omits the above/below lines when nothing is out of view, and the headings suffix when there are none', () => {
    expect(renderBody(obs([e(elem(1))]), { scope: 'viewport', maxChars: 1000 })).toBe('[1] button "Item 1"')
    const bare = renderBody(obs([e(elem(1, { inView: false, box: { x: 0, y: -50, w: 5, h: 10 } })), e(elem(2, { inView: false, box: { x: 0, y: 950, w: 5, h: 5 } }))]), { scope: 'viewport', maxChars: 1000 })
    expect(bare).toBe('↑ 1 more interactive elements above\n↓ 1 more interactive elements below')
  })

  it('lists only headings below when there are no elements below', () => {
    const body = renderBody(obs([h('Footer', 2, false, 900)]), { scope: 'viewport', maxChars: 1000 })
    expect(body).toBe('↓ 0 more interactive elements below; headings: "Footer"')
  })

  it('drops text lines from the end when over the size limit and says so', () => {
    const items: Item[] = [e(elem(1)), t('a'.repeat(50)), t('b'.repeat(50)), t('c'.repeat(50))]
    const body = renderBody(obs(items), { scope: 'page', maxChars: 130 })
    expect(body).toContain('[1] button "Item 1"')
    expect(body).toContain('a'.repeat(50))
    expect(body).not.toContain('c'.repeat(50))
    expect(body).toContain('(1 text lines omitted for size; browser_extract reads the full text)')
    expect(body).not.toContain('view cut for size')
  })

  it('warns when the view is still too big after every text line is gone', () => {
    const items: Item[] = [e(elem(1)), e(elem(2)), h('H'), t('x')]
    const body = renderBody(obs(items), { scope: 'page', maxChars: 10 })
    expect(body).toContain('(1 text lines omitted')
    expect(body).toContain('(view cut for size; use scope "viewport" or scroll)')
  })
})

describe('renderHeader', () => {
  it('prints title, URL and scroll position', () => {
    const header = renderHeader(obs([], { sy: 800, sh: 2400 }), { count: 1, active: 1 })
    expect(header).toBe('Title: Site\nURL: http://site.test/\nViewport 1000x800 · scroll 50% (screen 2 of 3)')
  })

  it('names the tab only when several are open, and flags an empty title', () => {
    const header = renderHeader(obs([], { title: '' }), { count: 3, active: 2 })
    expect(header).toContain('Title: (none)')
    expect(header).toContain('· tab 2 of 3')
  })

  it('warns about dialogs and truncated pages', () => {
    const header = renderHeader(obs([], { modal: true, truncated: true }), { count: 1, active: 1 })
    expect(header).toContain('A dialog is open')
    expect(header).toContain('The page is very large; the view is partial.')
  })

  it('survives a zero-height viewport', () => {
    expect(renderHeader(obs([], { vh: 0, sh: 0 }), { count: 1, active: 1 })).toContain('scroll 0% (screen 1 of 1)')
  })
})

describe('remember and diff', () => {
  const before = obs([h('Login'), t('Sign in'), e(elem(1, { name: 'Email' })), e(elem(2, { name: 'Go' }))])

  it('records fingerprint and text counts', () => {
    const memory = remember(obs([t('a'), t('a'), h('a'), e(elem(1)), e(elem(2))]))
    expect(memory.url).toBe('http://site.test/')
    expect(memory.texts.get('a')).toBe(3)
    expect([...memory.fingerprints.values()]).toEqual([1, 1])
  })

  it('treats a first view and a navigation as a major change', () => {
    const first = diff(before, undefined)
    expect(first).toMatchObject({ major: true, added: [], changed: [], newText: [], goneCount: 0 })
    expect(diff(before, { ...remember(before), url: 'http://other.test/' }).major).toBe(true)
  })

  it('reports nothing for an identical view', () => {
    const delta = diff(before, remember(before))
    expect(delta).toMatchObject({ major: false, goneCount: 0 })
    expect(delta.added).toEqual([])
    expect(delta.newText).toEqual([])
    expect(renderDelta(delta)).toBe('No visible change on the page.')
  })

  it('finds new elements, new visible text and what disappeared', () => {
    const after = obs([
      h('Login'), t('Sign in'), t('Wrong password'), t('offscreen note', false),
      e(elem(2, { name: 'Go' })), e(elem(9, { name: 'Retry' })),
    ])
    const delta = diff(after, remember(before))
    expect([...delta.freshIds]).toEqual([9])
    expect(delta.added.map(x => x.name)).toEqual(['Retry'])
    expect(delta.newText).toEqual(['Wrong password'])
    expect(delta.goneCount).toBe(1)
    expect(delta.goneNames).toEqual(['Email'])
    expect(delta.major).toBe(false)
  })

  it('counts duplicates: a second identical element is new, a repeated text is new text', () => {
    const prev = remember(obs([t('row'), e(elem(1, { name: 'Del' }))]))
    const after = obs([t('row'), t('row'), e(elem(1, { name: 'Del' })), e(elem(2, { name: 'Del' }))])
    const delta = diff(after, prev)
    expect(delta.added.map(x => x.id)).toEqual([2])
    expect(delta.newText).toEqual(['row'])
  })

  it('does not list unnamed elements or more than four names as gone', () => {
    const many = obs([1, 2, 3, 4, 5, 6].map(i => e(elem(i, { name: `N${String(i)}` }))).concat([e(elem(7, { name: '', hint: '' }))]))
    const delta = diff(obs([]), remember(many))
    expect(delta.goneCount).toBe(7)
    expect(delta.goneNames).toEqual(['N1', 'N2', 'N3', 'N4'])
  })

  it('reports elements whose state changed while they stayed on the page', () => {
    const prev = remember(obs([
      e(elem(1, { role: 'checkbox', name: 'Agree' })),
      e(elem(2, { name: 'Menu', expanded: false })),
      e(elem(3, { role: 'textbox', name: 'Q', value: '' })),
      e(elem(4, { name: 'Same' })),
    ]))
    const after = obs([
      e(elem(1, { role: 'checkbox', name: 'Agree', checked: true })),
      e(elem(2, { name: 'Menu', expanded: true })),
      e(elem(3, { role: 'textbox', name: 'Q', value: 'shoes' })),
      e(elem(4, { name: 'Same' })),
    ])
    const delta = diff(after, prev)
    expect(delta.changed.map(x => x.id)).toEqual([1, 2, 3])
    expect(delta.added).toEqual([])
    const text = renderDelta(delta)
    expect(text).toContain('Changed (3):')
    expect(text).toContain('[1] checkbox "Agree" [checked]')
    expect(text).toContain('[2] button "Menu" (expanded)')
    expect(text).not.toContain('No visible change')
  })

  it('reports selection and disabled changes and caps a long list of changes', () => {
    const prev = remember(obs(Array.from({ length: 18 }, (_, i) => e(elem(i + 1, { name: `Opt ${String(i)}` })))))
    const after = obs(Array.from({ length: 18 }, (_, i) => e(elem(i + 1, { name: `Opt ${String(i)}`, ...(i % 2 === 0 ? { selected: true } : { disabled: true }) }))))
    const delta = diff(after, prev)
    expect(delta.changed).toHaveLength(18)
    const text = renderDelta(delta)
    expect(text).toContain('Changed (18):')
    expect(text).toContain('  … and 3 more')
  })

  it('does not report state changes for elements whose fingerprint repeats', () => {
    const prev = remember(obs([e(elem(1, { name: 'Row', selected: false })), e(elem(2, { name: 'Row' }))]))
    const after = obs([e(elem(1, { name: 'Row', selected: true })), e(elem(2, { name: 'Row' }))])
    expect(diff(after, prev).changed).toEqual([])
  })

  it('is major only when most of a non-trivial page is new', () => {
    const prev = remember(obs([e(elem(1, { name: 'old' }))]))
    const fewNew = obs([1, 2, 3].map(i => e(elem(i, { name: `n${String(i)}` }))))
    expect(diff(fewNew, prev).major).toBe(false)
    const manyNew = obs([1, 2, 3, 4, 5, 6, 7, 8].map(i => e(elem(i, { name: `n${String(i)}` }))))
    expect(diff(manyNew, prev).major).toBe(true)
  })
})

describe('renderDelta', () => {
  it('lists new on-screen elements, off-screen counts, text and gone names', () => {
    const text = renderDelta({
      freshIds: new Set(), added: [elem(1, { name: 'Retry' }), elem(2, { inView: false })], changed: [],
      newText: ['Wrong password', 'x'.repeat(300)], goneNames: ['Email', 'Go'], goneCount: 2, major: false,
    })
    const lines = text.split('\n')
    expect(lines[0]).toBe('New on screen (1):')
    expect(lines[1]).toBe('  *[1] button "Retry"')
    expect(lines).toContain('1 new elements off screen.')
    expect(lines).toContain('  Wrong password')
    expect(lines).toContain(`  ${'x'.repeat(199)}…`)
    expect(lines.at(-1)).toBe('Gone: 2 elements ("Email", "Go").')
  })

  it('caps long lists and reports gone elements without names', () => {
    const added = Array.from({ length: 30 }, (_, i) => elem(i + 1))
    const newText = Array.from({ length: 14 }, (_, i) => `line ${String(i)}`)
    const text = renderDelta({ freshIds: new Set(), added, changed: [], newText, goneNames: [], goneCount: 3, major: false })
    expect(text).toContain('  … and 5 more')
    expect(text).toContain('  line 9')
    expect(text).not.toContain('line 10')
    expect(text).toContain('Gone: 3 elements.')
  })
})

interface FakeFrame {
  evaluate: (script: string) => Promise<unknown>
  evaluateHandle: (script: string) => Promise<{ asElement: () => { contentFrame: () => Promise<unknown> } | null }>
}

function snap(items: unknown[], patch: Record<string, unknown> = {}): Record<string, unknown> {
  return { url: 'http://site.test/', title: 'T', vw: 1000, vh: 800, sx: 0, sy: 0, sw: 1000, sh: 800, items, focus: 0, modal: false, truncated: false, ...patch }
}

function fake(snapshot: unknown, children: Record<number, unknown> = {}): FakeFrame {
  return {
    evaluate: async () => snapshot,
    evaluateHandle: async (script: string) => {
      const uid = Number(/resolve\((\d+)\)/.exec(script)?.[1])
      const child = children[uid]
      if (child === 'throw') throw new Error('detached')
      if (child === 'no-element') return { asElement: () => null }
      return { asElement: () => ({ contentFrame: async () => (child === 'contentFrame-throws' ? Promise.reject(new Error('gone')) : child) }) }
    },
  }
}

const asFrame = (value: FakeFrame): Frame => value as unknown as Frame

describe('collect', () => {
  it('returns undefined when the page script is missing or the frame is gone', async () => {
    expect(await collect(asFrame(fake(null)), new WeakMap(), { next: 1 })).toBeUndefined()
    const broken = { ...fake(null), evaluate: async () => { throw new Error('closed') } }
    expect(await collect(asFrame(broken), new WeakMap(), { next: 1 })).toBeUndefined()
  })

  it('fills defaults for sparse raw items and keeps the page fields', async () => {
    const main = fake(snap([{ k: 'e' }, { k: 'h' }, { k: 't' }, { k: 'g' }], { focus: 0 }))
    const view = await collect(asFrame(main), new WeakMap(), { next: 1 })
    expect(view).toMatchObject({ url: 'http://site.test/', title: 'T', vw: 1000, vh: 800, modal: false, truncated: false, focusId: undefined })
    expect(view?.items.map(i => i.k)).toEqual(['e', 'h', 't', 'g'])
    const first = view?.elems.get(0)
    expect(first).toMatchObject({ id: 0, uid: 0, role: 'clickable', name: '', tag: '', box: { x: 0, y: 0, w: 0, h: 0 }, inView: false })
    expect(first?.fingerprint).toBe('clickable||||')
    expect(view?.items[1]).toMatchObject({ k: 'h', level: 2, text: '', v: false })
    expect(view?.items[3]).toMatchObject({ k: 'g', name: '', y: 0, v: false })
  })

  it('maps every raw field of an element', async () => {
    const raw = {
      k: 'e', i: 7, r: 'combobox', n: 'Country', a: 'select', tag: 'select', type: 'select-one', val: 'ES', href: '/x',
      chk: true, dis: true, req: true, ro: true, exp: false, sel: true, foc: true, opts: ['ES', 'FR'], optc: 9,
      sy: 5, sh: 100, ch: 20, x: 10, y: 20, w: 30, h: 40, v: true,
    }
    const main = asFrame(fake(snap([raw], { focus: 7, modal: true, truncated: true })))
    const view = await collect(main, new WeakMap(), { next: 1 })
    expect(view).toMatchObject({ modal: true, truncated: true, focusId: 7 })
    expect(view?.elems.get(7)).toEqual({
      id: 7, frame: main, uid: 7, role: 'combobox', name: 'Country', hint: 'select', tag: 'select', type: 'select-one', value: 'ES',
      href: '/x', checked: true, disabled: true, required: true, readOnly: true, expanded: false, selected: true, focused: true,
      options: ['ES', 'FR'], optionCount: 9, scroll: { top: 5, height: 100, client: 20 },
      box: { x: 10, y: 20, w: 30, h: 40 }, inView: true, fingerprint: 'combobox|Country|select|/x|select-one',
    })
  })

  it('uses the hint in the fingerprint of an unnamed element and defaults partial scroll data', async () => {
    const view = await collect(asFrame(fake(snap([{ k: 'e', i: 1, a: 'icon', sy: 3 }]))), new WeakMap(), { next: 1 })
    expect(view?.elems.get(1)?.fingerprint).toBe('clickable|icon|||')
    expect(view?.elems.get(1)?.scroll).toEqual({ top: 3, height: 0, client: 0 })
  })

  it('hides headings and text that are below the fold or flagged hidden', async () => {
    const items = [
      { k: 'h', l: 3, t: 'Near', y: 10, v: true }, { k: 'h', t: 'Far', y: 900, v: true }, { k: 't', t: 'Near text', y: 20, v: true },
      { k: 't', t: 'Far text', y: 900, v: true }, { k: 't', t: 'Hidden', y: 5 }, { k: 'g', n: 'nav', y: 1, v: true },
      { k: 'h', t: 'No y', v: true },
    ]
    const view = await collect(asFrame(fake(snap(items))), new WeakMap(), { next: 1 })
    expect(view?.items.map(i => (i.k === 'h' || i.k === 't' ? i.v : undefined))).toEqual([true, false, true, false, false, undefined, true])
  })

  it('descends into iframes with stable ids, offset boxes and a labelled frame block', async () => {
    const child = fake(snap([{ k: 'e', i: 1, n: 'Pay', x: 5, y: 6, w: 10, h: 10 }], { focus: 1, modal: true }))
    const main = fake(snap([{ k: 'f', i: 4, n: 'checkout', src: 'pay.test', x: 100, y: 200 }]), { 4: child })
    const bases = new WeakMap<Frame, number>()
    const counter = { next: 1 }
    const view = await collect(asFrame(main), bases, counter)
    expect(view?.items.map(i => i.k)).toEqual(['f', 'e', 'f'])
    expect(view?.items[0]).toMatchObject({ k: 'f', start: true, label: 'checkout pay.test', y: 200 })
    expect(view?.elems.get(1001)?.box).toEqual({ x: 105, y: 206, w: 10, h: 10 })
    expect(view).toMatchObject({ focusId: 1001, modal: true })
    const again = await collect(asFrame(main), bases, counter)
    expect(again?.elems.has(1001)).toBe(true)
    expect(counter.next).toBe(2)
  })

  it('skips an iframe that cannot be resolved, entered or read', async () => {
    const dead = fake(null)
    const cases: Array<Record<number, unknown>> = [{ 1: 'throw' }, { 1: 'no-element' }, { 1: 'contentFrame-throws' }, { 1: null }, { 1: dead }]
    for (const children of cases) {
      const main = fake(snap([{ k: 'f', i: 1 }, { k: 't', t: 'after', v: true }]), children)
      const view = await collect(asFrame(main), new WeakMap(), { next: 1 })
      expect(view?.items.map(i => i.k)).toEqual(['t'])
    }
    const throwing = { ...fake(null), evaluate: async () => { throw new Error('navigated') } }
    const main = fake(snap([{ k: 'f', i: 1 }]), { 1: throwing })
    expect((await collect(asFrame(main), new WeakMap(), { next: 1 }))?.items).toEqual([])
  })

  it('stops at six frames and three levels of nesting', async () => {
    const leaf = (): FakeFrame => fake(snap([{ k: 'e', i: 1, n: 'leaf' }]))
    const wide = fake(snap(Array.from({ length: 8 }, (_, i) => ({ k: 'f', i: i + 1 }))), Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, leaf()])))
    const view = await collect(asFrame(wide), new WeakMap(), { next: 1 })
    expect(view?.items.filter(i => i.k === 'f' && i.start)).toHaveLength(6)

    const level3 = fake(snap([{ k: 'f', i: 1 }]), { 1: leaf() })
    const level2 = fake(snap([{ k: 'f', i: 1 }]), { 1: level3 })
    const level1 = fake(snap([{ k: 'f', i: 1 }]), { 1: level2 })
    const top = fake(snap([{ k: 'f', i: 1 }]), { 1: level1 })
    const deep = await collect(asFrame(top), new WeakMap(), { next: 1 })
    expect(deep?.items.filter(i => i.k === 'f' && i.start)).toHaveLength(3)
    expect(deep?.items.some(i => i.k === 'e')).toBe(false)
  })
})
