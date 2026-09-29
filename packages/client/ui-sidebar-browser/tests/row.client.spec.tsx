// @vitest-environment jsdom
/** The shared browser_* row: what it says for each call, that it never shows typed text, and when it opens the tab. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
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
    ['browser_screenshot', { region: 'B2:D4' }, 'action.screenshot', 'B2:D4'],
    ['browser_click', { id: 7 }, 'action.click', '[7]'],
    ['browser_click', { cell: 'C4' }, 'action.click', 'C4'],
    ['browser_click', { id: 3, hover: true }, 'action.hover', '[3]'],
    ['browser_type', { id: 2, text: 'hunter2' }, 'action.type', '[2]'],
    ['browser_press', { key: 'Enter' }, 'action.press', 'Enter'],
    ['browser_scroll', { direction: 'down' }, 'action.scroll', 'down'],
    ['browser_select', { id: 5, value: 'x' }, 'action.select', '[5]'],
    ['browser_extract', { id: 9 }, 'action.extract', '[9]'],
    ['browser_extract', {}, 'action.extract', ''],
    ['browser_tabs', { action: 'list' }, 'action.tabs', 'list'],
    ['browser_wait', { text: 'Done' }, 'action.wait', 'Done'],
    ['browser_wait', { ms: 500 }, 'action.wait', '500 ms'],
    ['browser_wait', {}, 'action.wait', ''],
    ['browser_close', {}, 'action.close', ''],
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

function row(argsRaw: string, overrides: Record<string, unknown> = {}) {
  const open = vi.fn()
  const Row = createBrowserRow(open)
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

  it('opens the tab from its button and offers inspect when the owner supplies it', () => {
    const open = vi.fn()
    const inspect = vi.fn()
    const Row = createBrowserRow(open)
    const block = { kind: 'result', call: { argsRaw: '{}' }, isError: false, content: [] }
    const { getAllByRole } = render(<Row {...rowProps({ toolName: 'browser_close', block, sessionId: 's-2', t, inspect })} />)
    const [openButton, inspectButton] = getAllByRole('button')
    fireEvent.click(openButton as HTMLElement)
    expect(open).toHaveBeenCalledWith('s-2')
    fireEvent.click(inspectButton as HTMLElement)
    expect(inspect).toHaveBeenCalledTimes(1)
  })

  it('falls back to empty arguments when a settled call carries none', () => {
    const { container } = row('', { kind: 'result', isError: false, content: [], call: undefined })
    expect(container.textContent).toContain(en['action.type'])
  })
})
