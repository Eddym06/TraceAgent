import { describe, expect, it } from 'vitest'
import { presentBrowserCall, presentBrowserResult } from '../src/presentation.ts'

const result = (content: unknown[], isError = false) => ({ content, isError }) as never

describe('presentBrowserCall', () => {
  it.each([
    ['browser_navigate', { url: 'https://a.test/x' }, 'Open https://a.test/x', 'fetch'],
    ['browser_navigate', { action: 'back' }, 'Back page', 'fetch'],
    ['browser_navigate', { action: 'reload' }, 'Reload page', 'fetch'],
    ['browser_observe', {}, 'Look at the visible page', 'read'],
    ['browser_observe', { scope: 'page' }, 'Look at the whole page', 'read'],
    ['browser_observe', { query: 'Search' }, 'Find Search', 'read'],
    ['browser_screenshot', { region: 'B2:D4' }, 'Screenshot B2:D4', 'read'],
    ['browser_screenshot', {}, 'Screenshot', 'read'],
    ['browser_click', { id: 7 }, 'Click [7]', 'other'],
    ['browser_click', { cell: 'C4', hover: true }, 'Hover C4', 'other'],
    ['browser_type', { id: 2, text: 'hunter2' }, 'Type into [2]', 'other'],
    ['browser_type', { id: 2, text: 'hunter2', submit: true }, 'Type and submit in [2]', 'other'],
    ['browser_press', { key: 'Enter' }, 'Press Enter', 'other'],
    ['browser_scroll', { direction: 'down' }, 'Scroll down', 'other'],
    ['browser_select', { id: 5, value: 'Chile' }, 'Select in [5]', 'other'],
    ['browser_fill_form', { fields: [{ id: 5, value: 'Chile' }, { id: 6, value: 'true' }] }, 'Fill 2 field(s)', 'other'],
    ['browser_extract', {}, 'Read the page text', 'read'],
    ['browser_extract', { id: 9 }, 'Read [9]', 'read'],
    ['browser_tabs', { action: 'list' }, 'Tabs: list', 'other'],
    ['browser_wait', { text: 'Done' }, 'Wait for Done', 'other'],
    ['browser_wait', { gone_text: 'Loading' }, 'Wait for Loading', 'other'],
    ['browser_wait', { ms: 500 }, 'Wait for 500 ms', 'other'],
    ['browser_wait', { url: '/results' }, 'Wait for /results', 'other'],
    ['browser_wait', { id: 8 }, 'Wait for element [8] visible', 'other'],
    ['browser_wait', {}, 'Wait for', 'other'],
    ['browser_upload', { id: 4, path: '/work/docs/report.pdf' }, 'Upload report.pdf', 'other'],
    ['browser_upload', {}, 'Upload', 'other'],
    ['browser_drag', { from: 3, to: 'C4' }, 'Drag 3 to C4', 'other'],
    ['browser_eval', { expression: 'document.title' }, 'Run script in the page', 'execute'],
    ['browser_dialog', { action: 'dismiss' }, 'Resolve dialog dismiss', 'other'],
    ['browser_close', {}, 'Close the browser', 'other'],
    ['browser_mystery', {}, 'Browser action', 'other'],
  ])('%s %j -> %s', (tool, args, title, kind) => {
    expect(presentBrowserCall(tool, args)).toMatchObject({ card: 'generic', title, kind })
  })

  it('keeps the URL and the script as the salient input, and never the typed text', () => {
    expect(presentBrowserCall('browser_navigate', { url: 'https://a.test' }).rawInput).toBe('https://a.test')
    expect(presentBrowserCall('browser_eval', { expression: '1+1' }).rawInput).toBe('1+1')
    expect(JSON.stringify(presentBrowserCall('browser_type', { id: 1, text: 'hunter2' }))).not.toContain('hunter2')
  })

  it('shortens a very long address and tolerates malformed arguments', () => {
    const title = presentBrowserCall('browser_navigate', { url: `https://a.test/${'x'.repeat(300)}` }).title
    expect(title).toHaveLength(90)
    expect(title.endsWith('…')).toBe(true)
    expect(presentBrowserCall('browser_click', null).title).toBe('Click')
    expect(presentBrowserCall('browser_click', 'x').title).toBe('Click')
  })
})

describe('presentBrowserResult', () => {
  const page = 'URL: https://a.test/\nTitle: A\n\nTabs: 1\nChanged: 2 items\n\nline5\nline6\nline7\n<page_content untrusted="true">\nSECRET BODY\n</page_content>'

  it('keeps the title and the header lines, and leaves the page body out of the card', () => {
    const view = presentBrowserResult('browser_navigate', { url: 'https://a.test/' }, result([{ type: 'text', text: page }]))
    expect(view).toMatchObject({ card: 'generic', title: 'Open https://a.test/' })
    const text = JSON.stringify(view.content)
    expect(text).toContain('URL: https://a.test/')
    expect(text).not.toContain('SECRET BODY')
    expect(text).not.toContain('line7')
  })

  it('shows the images of a screenshot before its header', () => {
    const image = { type: 'image', attachmentId: 'a1' }
    const view = presentBrowserResult('browser_screenshot', {}, result([{ type: 'text', text: 'URL: https://a.test/' }, image]))
    expect(view.content?.[0]).toEqual(image)
    expect(view.content?.[1]).toEqual({ type: 'text', text: 'URL: https://a.test/' })
  })

  it('marks a failure in the title and keeps its message', () => {
    const view = presentBrowserResult('browser_click', { id: 3 }, result([{ type: 'text', text: 'There is no element [3].' }], true))
    expect(view.title).toBe('Click [3] failed')
    expect(view.content).toEqual([{ type: 'text', text: 'There is no element [3].' }])
  })

  it('has no content for a result without text', () => {
    expect(presentBrowserResult('browser_close', {}, result([])).content).toEqual([])
    expect(presentBrowserResult('browser_screenshot', {}, result([{ type: 'image' }])).content).toEqual([{ type: 'image' }])
  })
})
