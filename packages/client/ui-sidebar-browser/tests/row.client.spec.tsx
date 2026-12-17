// @vitest-environment jsdom
/** The shared browser_* row: what it says for each call, that it never shows typed text, and when it opens the tab. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { createBrowserRow, describeCall } from '../src/client/BrowserRow.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en)

describe('describeCall', () => {
  it.each([
    ['browser_navigate', { url: 'https://a.test' }, 'action.navigate', 'https://a.test'],
    ['browser_navigate', { action: 'back' }, 'action.back', ''],
    ['browser_navigate', { action: 'forward' }, 'action.forward', ''],
    ['browser_navigate', { action: 'reload' }, 'action.reload', ''],
    ['browser_observe', { scope: 'page' }, 'action.observe', 'page'],
    ['browser_observe', { query: 'Search' }, 'action.observe', 'Search'],
    ['browser_screenshot', { region: 'B2:D4' }, 'action.screenshot', 'B2:D4'],
    ['browser_click', { id: 7 }, 'action.click', '[7]'],
    ['browser_click', { cell: 'C4' }, 'action.click', 'C4'],
    ['browser_click', { id: 3, hover: true }, 'action.hover', '[3]'],
    ['browser_type', { id: 2, text: 'hunter2' }, 'action.type', '[2]'],
    ['browser_press', { key: 'Enter' }, 'action.press', 'Enter'],
    ['browser_scroll', { direction: 'down' }, 'action.scroll', 'down'],
    ['browser_select', { id: 5, value: 'x' }, 'action.select', '[5]'],
    ['browser_fill_form', { fields: [{ id: 5, value: 'secret' }, { id: 6, value: 'true' }] }, 'action.fill', '[5] [6]'],
    ['browser_extract', { id: 9 }, 'action.extract', '[9]'],
    ['browser_extract', {}, 'action.extract', ''],
    ['browser_tabs', { action: 'list' }, 'action.tabs', 'list'],
    ['browser_wait', { text: 'Done' }, 'action.wait', 'Done'],
    ['browser_wait', { url: '/results' }, 'action.wait', '/results'],
    ['browser_wait', { id: 8, state: 'hidden' }, 'action.wait', '[8] hidden'],
    ['browser_wait', { ms: 500 }, 'action.wait', '500 ms'],
    ['browser_wait', {}, 'action.wait', ''],
    ['browser_close', {}, 'action.close', ''],
    ['browser_dialog', { action: 'dismiss' }, 'action.dialog', 'dismiss'],
    ['browser_upload', { id: 4, path: '/work/docs/report.pdf' }, 'action.upload', '[4] report.pdf'],
    ['browser_upload', { path: 'C:\\files\\a.txt' }, 'action.upload', 'a.txt'],
    ['browser_drag', { from: 3, to: 'C4' }, 'action.drag', '3 → C4'],
    ['browser_eval', { expression: 'secret()' }, 'action.eval', ''],
    ['browser_other', {}, 'action.other', ''],
  ])('%s %j -> %s %j', (tool, args, action, target) => {
    expect(describeCall(tool, JSON.stringify(args))).toEqual({ action, target })
  })

  it('keeps the action while the arguments are still a truncated prefix or not an object', () => {
    expect(describeCall('browser_navigate', '{"url":"htt')).toEqual({ action: 'action.navigate', target: '' })
    expect(describeCall('browser_press', '"Enter"')).toEqual({ action: 'action.press', target: '' })
  })
})

/** The row reads a handful of its props; the rest of the owner kit is framework-injected. */
function rowProps(value: Record<string, unknown>): Parameters<ReturnType<typeof createBrowserRow>>[0] {
  return value as unknown as Parameters<ReturnType<typeof createBrowserRow>>[0]
}

function actions() {
  return { openOnce: vi.fn(), open: vi.fn(), openUrl: vi.fn() }
}

function row(argsRaw: string, overrides: Record<string, unknown> = {}) {
  const { openOnce: open, ...rest } = actions()
  const Row = createBrowserRow({ openOnce: open, ...rest })
  const settled = 'kind' in overrides
  const block = settled ? { call: { argsRaw }, ...overrides } : { argsRaw, ...overrides }
  const utils = render(<Row {...rowProps({ toolName: 'browser_type', block, sessionId: 's-1', t })} />)
  return { ...utils, open }
}

describe('BrowserRow', () => {
  it('shows the action and target of a running call, never the typed text, and opens the tab', () => {
    const { container, open } = row('{"id":4,"text":"hunter2"}')
    expect(container.textContent).toContain(en['action.type'])
    expect(container.textContent).toContain('[4]')
    expect(container.textContent).not.toContain('hunter2')
    expect(container.querySelector('[data-state]')?.getAttribute('data-state')).toBe('running')
    expect(open).toHaveBeenCalledWith('s-1')
  })

  it('does not open the tab for a call that has already settled', () => {
    const { container, open } = row('{"id":4}', { kind: 'result', isError: false, content: [] })
    expect(container.querySelector('[data-state]')?.getAttribute('data-state')).toBe('ok')
    expect(open).not.toHaveBeenCalled()
  })

  it.each([
    ['error', { kind: 'result', isError: true, content: [] }],
    ['stopped', { kind: 'result', isError: true, error: { code: 'interrupted' }, content: [] }],
  ])('marks a %s call', (state, overrides) => {
    const { container } = row('{}', overrides)
    expect(container.querySelector('[data-state]')?.getAttribute('data-state')).toBe(state)
  })

  it('opens the tab from its button every time, and offers inspect when the owner supplies it', () => {
    const acts = actions()
    const inspect = vi.fn()
    const Row = createBrowserRow(acts)
    const block = { kind: 'result', call: { argsRaw: '{}' }, isError: false, content: [] }
    const { getAllByRole } = render(<Row {...rowProps({ toolName: 'browser_close', block, sessionId: 's-2', t, inspect })} />)
    const [openButton, inspectButton] = getAllByRole('button')
    // The user asked: this is not the once-per-session automatic opening, so a second press acts too.
    fireEvent.click(openButton as HTMLElement)
    fireEvent.click(openButton as HTMLElement)
    expect(acts.open).toHaveBeenCalledTimes(2)
    expect(acts.openOnce).not.toHaveBeenCalled()
    fireEvent.click(inspectButton as HTMLElement)
    expect(inspect).toHaveBeenCalledTimes(1)
  })

  it('makes a visited address a control that opens that page in the agent browser', () => {
    const acts = actions()
    const Row = createBrowserRow(acts)
    const block = { kind: 'result', call: { argsRaw: '{"url":"https://example.com/a"}' }, isError: false, content: [] }
    const { getByRole } = render(<Row {...rowProps({ toolName: 'browser_navigate', block, sessionId: 's-3', t })} />)
    fireEvent.click(getByRole('button', { name: 'https://example.com/a' }))
    expect(acts.openUrl).toHaveBeenCalledWith('https://example.com/a')
  })

  it('falls back to empty arguments when a settled call carries none', () => {
    const { container } = row('', { kind: 'result', isError: false, content: [], call: undefined })
    expect(container.textContent).toContain(en['action.type'])
  })
})

describe('BrowserRow screenshots', () => {
  const ref = (id: string) => ({ type: 'image', attachment: { attachmentId: id, mediaType: 'image/jpeg', bytes: 1, width: 1, height: 1 } })
  const shot = (content: unknown[]) => ({ kind: 'result', call: { argsRaw: '{}' }, isError: false, content })

  function mount(loadImage: (ref: unknown) => Promise<string>, content: unknown[], toolName = 'browser_screenshot') {
    const Row = createBrowserRow(actions())
    return render(<Row {...rowProps({ toolName, block: shot(content), sessionId: 's-1', t, loadImage })} />)
  }

  it('shows the thumbnails of a settled screenshot, loaded through the session loader', async () => {
    const loadImage = vi.fn(async (attachment: unknown) => `blob:${(attachment as { attachmentId: string }).attachmentId}`)
    const { container } = mount(loadImage, [{ type: 'text', text: 'ok' }, ref('a1'), ref('a2')])
    await waitFor(() => { expect(container.querySelectorAll('img')).toHaveLength(2) })
    expect([...container.querySelectorAll('img')].map(img => img.getAttribute('src'))).toEqual(['blob:a1', 'blob:a2'])
    expect(container.querySelector('img')?.getAttribute('alt')).toBe(en['row.screenshot'])
  })

  it('shows no thumbnail while loading, when loading fails, or for a call that made none', async () => {
    const failing = vi.fn(async () => { throw new Error('gone') })
    const { container } = mount(failing, [ref('a1')])
    await waitFor(() => { expect(failing).toHaveBeenCalled() })
    expect(container.querySelector('img')).toBeNull()
    expect(mount(vi.fn(), [{ type: 'text', text: 'no image' }]).container.querySelector('img')).toBeNull()
    expect(mount(vi.fn(), [ref('a1')], 'browser_observe').container.querySelector('img')).toBeNull()
  })

  it('ignores a load that settles after the row has gone', async () => {
    let finish: (url: string) => void = () => {}
    const loadImage = vi.fn(() => new Promise<string>((resolve) => { finish = resolve }))
    const { container, unmount } = mount(loadImage, [ref('a1')])
    unmount()
    finish('blob:late')
    await Promise.resolve()
    expect(container.querySelector('img')).toBeNull()
  })

  it('does not draw thumbnails for a call still running', () => {
    const Row = createBrowserRow(actions())
    const { container } = render(<Row {...rowProps({ toolName: 'browser_screenshot', block: { argsRaw: '{}' }, sessionId: 's-1', t, loadImage: vi.fn() })} />)
    expect(container.querySelector('img')).toBeNull()
  })
})
