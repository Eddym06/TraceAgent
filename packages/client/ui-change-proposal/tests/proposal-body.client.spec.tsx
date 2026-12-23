// @vitest-environment jsdom
/** The Proposal tab as the user meets it: comparing, deciding, and what each outcome says. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import type { ProposalFileDiff, ProposalInfo, ProposalList } from '@eddym06/traceagent-change-proposals/types'
import { en, es } from '../src/client/locales.ts'
import { ProposalBody } from '../src/client/ProposalBody.tsx'
import type { ProposalBodyProps } from '../src/client/ProposalBody.tsx'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete document.documentElement.dataset.presentation
})

const VIEWS: ProposalInfo['views'] = [
  { name: 'desktop', width: 1280, heights: { before: 2000, after: 2100 }, changed: 0.1, changedFrom: 1000 },
  { name: 'mobile', width: 390, heights: { before: 3000, after: 3000 }, changed: 0 },
]

function proposal(overrides: Partial<Omit<ProposalInfo, 'id'>> & { id?: string } = {}): ProposalInfo {
  return {
    id: 'p1', title: 'Botón verde', summary: 'El botón de compra pasa a verde.', state: 'ready', page: '/pricing', realData: false,
    files: [{ path: 'a.css', kind: 'modified' }], views: VIEWS, ...overrides,
  } as ProposalInfo
}

const FILES: ProposalFileDiff[] = [
  { path: 'a.css', kind: 'modified', before: 'color: blue;\n', after: 'color: green;\n' },
  { path: 'old.css', kind: 'deleted', before: 'gone\n', after: null },
]

/** The tab over a proposal list the test replaces, as a host projection does. */
function mount(initial: ProposalList | undefined, { t = makeTranslate(en), params }: { t?: unknown; params?: unknown } = {}) {
  const calls = {
    apply: vi.fn(() => Promise.resolve()),
    undo: vi.fn(() => Promise.resolve()),
    discard: vi.fn(() => Promise.resolve()),
    capture: vi.fn((_session: string, id: string, side: string, view: string) =>
      Promise.resolve({ mediaType: 'image/png' as const, data: btoa(`${id} ${side} ${view}`) })),
    files: vi.fn(() => Promise.resolve(FILES)),
    send: vi.fn(() => Promise.resolve()),
  }
  const element = (list: ProposalList | undefined, navigation: unknown): React.ReactElement => (
    <ProposalBody {...{
      sessionId: 's1', t, ...calls,
      useProjection: () => list,
      useTabInfo: () => ({ tab: { navigation } }),
    } as unknown as ProposalBodyProps}
    />
  )
  const view = render(element(initial, { params, revision: 1 }))
  return {
    ...calls, ...view,
    show: (list: ProposalList, next: { params?: unknown; revision: number } = { params, revision: 1 }): void => {
      view.rerender(element(list, next))
    },
  }
}

/** The picture the user sees, by what its data says it is. */
function shownPicture(container: HTMLElement): string {
  const source = container.querySelector('img[data-shown="true"]')?.getAttribute('src') ?? ''
  return source === '' ? '' : atob(source.slice(source.indexOf(',') + 1))
}

async function pictures(container: HTMLElement): Promise<void> {
  await waitFor(() => { expect(container.querySelectorAll('img')).toHaveLength(2) })
}

describe('comparing', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  })

  it('opens on the changed version, at the change, and switches without moving', async () => {
    const { container, capture } = mount([proposal()])
    expect(screen.getByText(en['picture.loading'])).toBeTruthy()
    await pictures(container)
    expect(shownPicture(container)).toBe('p1 after desktop')
    expect(screen.getByRole('img').getAttribute('alt')).toBe('After: /pricing on a computer screen')
    const area = screen.getByRole('group', { name: en['side.hint'] })
    // 1000 of 1280 px at half size is 500 px down, shown a quarter of the area from the top.
    expect(area.scrollTop).toBe(400)
    fireEvent.click(screen.getByRole('radio', { name: 'Before' }))
    expect(shownPicture(container)).toBe('p1 before desktop')
    expect(area.scrollTop).toBe(400)
    expect(capture).toHaveBeenCalledTimes(2)
  })

  it('switches with the arrow keys on the picture and on the selector', async () => {
    const { container } = mount([proposal()])
    await pictures(container)
    const area = screen.getByRole('group', { name: en['side.hint'] })
    fireEvent.keyDown(area, { key: 'ArrowLeft' })
    expect(shownPicture(container)).toBe('p1 before desktop')
    fireEvent.keyDown(area, { key: 'ArrowDown' })
    expect(shownPicture(container)).toBe('p1 before desktop')
    fireEvent.keyDown(area, { key: 'ArrowRight' })
    expect(shownPicture(container)).toBe('p1 after desktop')
    const selector = screen.getByRole('radiogroup', { name: en['side.label'] })
    fireEvent.keyDown(selector, { key: 'ArrowRight' })
    expect(shownPicture(container)).toBe('p1 before desktop')
    expect(document.activeElement?.textContent).toBe('Before')
    fireEvent.keyDown(selector, { key: 'ArrowUp' })
    fireEvent.keyDown(selector, { key: 'Tab' })
    expect(shownPicture(container)).toBe('p1 after desktop')
    fireEvent.keyDown(selector, { key: 'ArrowDown' })
    fireEvent.keyDown(selector, { key: 'ArrowLeft' })
    expect(shownPicture(container)).toBe('p1 after desktop')
  })

  it('shows the phone screen on request, and first on a phone', async () => {
    const first = mount([proposal()])
    await pictures(first.container)
    fireEvent.click(screen.getByRole('radio', { name: 'Phone' }))
    await waitFor(() => { expect(shownPicture(first.container)).toBe('p1 after mobile') })
    expect(screen.getByText(en.same)).toBeTruthy()
    expect(screen.getByRole('group', { name: en['side.hint'] }).scrollTop).toBe(0)
    cleanup()
    document.documentElement.dataset.presentation = 'mobile'
    const second = mount([proposal()])
    await waitFor(() => { expect(shownPicture(second.container)).toBe('p1 after mobile') })
  })

  it('says when the pictures are gone, and ignores an answer that comes after the tab closed', async () => {
    const lost = mount([proposal()])
    lost.capture.mockImplementation(() => Promise.reject(new Error('gone')))
    fireEvent.click(screen.getByRole('radio', { name: 'Phone' }))
    expect(await screen.findByText(en['picture.failed'])).toBeTruthy()
    lost.unmount()
    for (const answer of [() => Promise.resolve({ mediaType: 'image/png' as const, data: '' }), () => Promise.reject(new Error('gone'))]) {
      const closed = mount([proposal()])
      closed.capture.mockImplementation(answer)
      fireEvent.click(screen.getByRole('radio', { name: 'Phone' }))
      closed.unmount()
      await act(async () => { await Promise.allSettled(closed.capture.mock.results.map(result => result.value as Promise<unknown>)) })
    }
  })

  it('shows the exact text of every file, read once', async () => {
    const { files } = mount([proposal()])
    const toggle = screen.getByRole('button', { name: en['diff.show'] })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(await screen.findByText('old.css')).toBeTruthy()
    expect(document.body.textContent).toContain('color: green;')
    expect(document.body.textContent).toContain('2 files')
    fireEvent.click(toggle)
    expect(screen.queryByText('old.css')).toBeNull()
    fireEvent.click(toggle)
    expect(files).toHaveBeenCalledTimes(1)
  })

  it('folds a long change, and says when it is gone', async () => {
    const long = mount([proposal()])
    long.files.mockResolvedValue([{ path: 'a', kind: 'added', before: null, after: Array.from({ length: 60 }, (_, line) => `line ${String(line)}`).join('\n') }])
    fireEvent.click(screen.getByRole('button', { name: en['diff.show'] }))
    const more = await screen.findByRole('button', { name: /^Show \d+ more lines$/ })
    expect(document.body.textContent).toContain('1 file')
    fireEvent.click(more)
    expect(document.body.textContent).toContain('line 30')
    cleanup()
    const gone = mount([proposal()])
    gone.files.mockRejectedValue(new Error('gone'))
    fireEvent.click(screen.getByRole('button', { name: en['diff.show'] }))
    expect(await screen.findByText(en['diff.failed'])).toBeTruthy()
  })
})

describe('deciding', () => {
  it('applies with one press, and offers to undo', async () => {
    const m = mount([proposal()])
    let finish: () => void = () => {}
    m.apply.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    fireEvent.click(screen.getByRole('button', { name: en.apply }))
    expect(m.apply).toHaveBeenCalledExactlyOnceWith('s1', 'p1')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.applying }).disabled).toBe(true)
    m.show([proposal({ state: 'applying' })])
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.applying }).disabled).toBe(true)
    await act(async () => { finish(); await Promise.resolve() })
    m.show([proposal({ state: 'applied' })])
    expect(screen.getByText(en['done.applied'])).toBeTruthy()
    m.undo.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    fireEvent.click(screen.getByRole('button', { name: en.undo }))
    expect(m.undo).toHaveBeenCalledWith('s1', 'p1')
    expect(screen.getByRole('button', { name: en.undoing })).toBeTruthy()
    await act(async () => { finish(); await Promise.resolve() })
    m.show([proposal({ state: 'undone' })])
    expect(screen.getByText(en['done.undone'])).toBeTruthy()
    expect(screen.getByRole('button', { name: en.apply })).toBeTruthy()
  })

  it('discards, and says that nothing changed', async () => {
    const m = mount([proposal()])
    fireEvent.click(screen.getByRole('button', { name: en.discard }))
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>('button', { name: en.apply }).disabled).toBe(false) })
    expect(m.discard).toHaveBeenCalledWith('s1', 'p1')
    m.show([proposal({ state: 'discarded', views: [] })])
    expect(screen.getByText(en['done.discarded'])).toBeTruthy()
    expect(screen.queryAllByRole('button')).toEqual([])
  })

  it('sends an adjustment as the user\'s own message', async () => {
    const m = mount([proposal()], { t: makeTranslate(es) })
    const ask = (): void => { fireEvent.click(screen.getByRole('button', { name: es.adjust })) }
    ask()
    const field = screen.getByRole('textbox', { name: es['adjust.label'] })
    expect(document.activeElement).toBe(field)
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(m.send).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: ' más grande ' } })
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
    fireEvent.keyDown(field, { key: 'x' })
    expect(m.send).not.toHaveBeenCalled()
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(m.send).toHaveBeenCalledWith('s1', 'Ajusta la propuesta p1 («Botón verde»): más grande')
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>('button', { name: es.adjust }).disabled).toBe(false) })
    ask()
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
    expect(screen.queryByRole('textbox')).toBeNull()
    ask()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'rojo' } })
    fireEvent.click(screen.getByRole('button', { name: es['adjust.send'] }))
    await waitFor(() => { expect(m.send).toHaveBeenCalledTimes(2) })
    ask()
    fireEvent.click(screen.getByRole('button', { name: es.cancel }))
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it.each([[new Error('no connection'), 'no connection'], ['odd', 'odd']])('says why a press did not work: %s', async (reason, text) => {
    const m = mount([proposal()])
    m.apply.mockRejectedValue(reason)
    fireEvent.click(screen.getByRole('button', { name: en.apply }))
    expect((await screen.findByRole('alert')).textContent).toBe(`That did not work: ${text}`)
    m.apply.mockResolvedValue(undefined)
    fireEvent.click(screen.getByRole('button', { name: en.apply }))
    await waitFor(() => { expect(screen.queryByRole('alert')).toBeNull() })
  })
})

describe('what can go wrong', () => {
  it('explains an out-of-date proposal and asks the agent to make it again', async () => {
    const m = mount([proposal({ state: 'stale', changedFiles: ['a.css', 'b.css'] })])
    expect(screen.getByRole('alert').textContent).toContain(en['stale.title'])
    expect(screen.getByRole('alert').textContent).toContain('a.css, b.css')
    expect(screen.queryByRole('button', { name: en.apply })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en.redo }))
    await waitFor(() => { expect(m.send).toHaveBeenCalledWith('s1', expect.stringContaining('Proposal p1 ("Botón verde") is out of date.')) })
  })

  it('keeps Apply after a write that failed or was cut short', () => {
    const m = mount([proposal({ state: 'conflict', failure: { code: 'write', detail: 'disk full' } })])
    expect(screen.getByRole('alert').textContent).toBe(`${en['conflict.title']}disk full${en['conflict.text']}`)
    m.show([proposal({ state: 'conflict', failure: { code: 'interrupted', detail: '' } })])
    expect(screen.getByRole('alert').textContent).toBe(en['conflict.interrupted'])
    expect(screen.getByRole('button', { name: en.apply })).toBeTruthy()
    m.show([proposal({ state: 'applied', failure: { code: 'write', detail: 'disk full' } })])
    expect(screen.getByRole('alert').textContent).toBe(`${en['conflict.title']}disk full`)
    m.show([proposal({ state: 'applied', changedFiles: ['a.css'] })])
    expect(screen.getByRole('alert').textContent).toBe('Not undone, because these files changed later: a.css')
  })

  it('shows the steps while it is prepared, and can be called off', () => {
    const m = mount([proposal({ state: 'preparing', stage: 'copying', views: [], realData: true })])
    expect(screen.getByRole('heading', { name: en['waiting.title'] })).toBeTruthy()
    expect(screen.getByText(en.realData)).toBeTruthy()
    m.show([proposal({ state: 'building', stage: 'starting', views: [] })])
    expect(screen.getAllByRole('listitem').map(item => [item.getAttribute('data-progress'), item.getAttribute('aria-current')]))
      .toEqual([['done', null], ['active', 'step'], ['pending', null]])
    expect(screen.queryByRole('button', { name: en['diff.show'] })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en.cancel }))
    expect(m.discard).toHaveBeenCalledWith('s1', 'p1')
  })

  it('says which version did not start and what it printed, and lets the agent fix it', async () => {
    const m = mount([proposal({ state: 'failed', views: [], failure: { code: 'start', side: 'after', detail: 'npm run dev: Missing script' } })])
    expect(screen.getByRole('heading', { name: en['failed.start.after'] })).toBeTruthy()
    expect(document.body.textContent).toContain('npm run dev: Missing script')
    expect(screen.getByText(en['failed.text'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.fix }))
    await waitFor(() => { expect(m.send).toHaveBeenCalledWith('s1', expect.stringContaining('Find out why')) })
    m.show([proposal({ state: 'failed', views: [], failure: { code: 'start', side: 'before', detail: '' } })])
    expect(screen.getByRole('heading', { name: en['failed.start'] })).toBeTruthy()
    m.show([proposal({ state: 'failed', views: [] })])
    expect(screen.getByRole('heading', { name: en['failed.interrupted'] })).toBeTruthy()
  })
})

describe('several proposals', () => {
  const list = [
    proposal({ id: 'p1', title: 'Verde' }), proposal({ id: 'p2', title: 'Rojo' }), proposal({ id: 'p3', title: 'Fuera', state: 'discarded', views: [] }),
  ]

  it('opens the newest one that is still open, and lets the user go back to another', () => {
    const { container, show } = mount(list)
    const shown = (): string | null | undefined => container.querySelector('[data-proposal]')?.getAttribute('data-proposal')
    expect(shown()).toBe('p2')
    const versions = screen.getByRole('combobox', { name: en.choose })
    expect([...versions.querySelectorAll('option')].map(option => option.textContent)).toEqual(['Verde', 'Rojo'])
    fireEvent.change(versions, { target: { value: 'p1' } })
    expect(shown()).toBe('p1')
    // The row of a newer proposal sends the tab there.
    show([...list, proposal({ id: 'p4', title: 'Azul' })], { params: { proposal: 'p4' }, revision: 2 })
    expect(shown()).toBe('p4')
  })

  it('shows the one it was opened for, also when it was discarded', () => {
    const { container } = mount(list, { params: { proposal: 'p3' } })
    expect(container.querySelector('[data-proposal]')?.getAttribute('data-proposal')).toBe('p3')
    cleanup()
    const other = mount([list[2] as ProposalInfo], { params: { line: 3 } })
    expect(other.container.querySelector('[data-proposal]')?.getAttribute('data-proposal')).toBe('p3')
  })

  it('says what will appear here before the first one', () => {
    mount(undefined)
    expect(screen.getByText(en.empty)).toBeTruthy()
    cleanup()
    mount([])
    expect(screen.getByText(en.empty)).toBeTruthy()
  })
})
