// @vitest-environment jsdom
/** The drawing's document, its reader, and what the card accepts from the frame. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { readWidget } from '../src/client/widget.ts'
import { widgetDocument, WIDGET_MESSAGE } from '../src/client/widget-document.ts'
import { WidgetCard, type WidgetCardProps } from '../src/client/WidgetCard.tsx'

afterEach(cleanup)

const THEME = {
  text: '#fff', muted: '#999', border: '#333', surface: '#111', accent: '#0af', scheme: 'dark' as const, font: 'sans-serif',
}

describe('widgetDocument', () => {
  it('nests the drawing under a policy that forbids network and frame navigation', () => {
    const source = widgetDocument('<p id="x">"hi" & bye</p>', THEME)
    const outer = new DOMParser().parseFromString(source, 'text/html')
    const policy = outer.querySelector('meta[http-equiv]')?.getAttribute('content')
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("frame-src 'none'")
    const frame = outer.querySelector('iframe')
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(frame?.getAttribute('srcdoc')).toContain('<p id="x">"hi" & bye</p>')
  })

  it('keeps a theme value from leaving its declaration', () => {
    const source = widgetDocument('<p/>', { ...THEME, text: 'red}</style><script>bad()</script>' })
    expect(source).not.toContain('<script>bad()')
  })
})

describe('readWidget', () => {
  it('reads a drawing and refuses a malformed record', () => {
    expect(readWidget('{"title":" a ","code":"<svg/>"}')).toEqual({ title: 'a', code: '<svg/>' })
    for (const raw of ['{', 'null', '{"title":"a"}', '{"title":"","code":"x"}']) expect(readWidget(raw)).toBeUndefined()
  })
})

function card(draft: string) {
  const setDraft = vi.fn()
  const props = {
    node: { data: { title: 'two_options', code: '<p/>' } },
    useInput: (select: (state: unknown) => unknown) => select({ draft }),
    inputActions: { setDraft },
    t: (key: string) => key,
  } as unknown as WidgetCardProps
  const view = render(<WidgetCard {...props} />)
  const frame = view.container.querySelector('iframe') as HTMLIFrameElement
  const post = (data: unknown, source: unknown = frame.contentWindow) => {
    act(() => { window.dispatchEvent(new MessageEvent('message', { data, source: source as Window })) })
  }
  return { view, frame, setDraft, post }
}

describe('WidgetCard', () => {
  it('names the drawing and follows the height the frame reports, up to its limit', () => {
    const { view, frame, post } = card('')
    expect(view.container.querySelector('figcaption')?.textContent).toBe('two options')
    post({ source: WIDGET_MESSAGE, type: 'size', height: 300 })
    expect(frame.style.height).toBe('300px')
    post({ source: WIDGET_MESSAGE, type: 'size', height: 90_000 })
    expect(frame.style.height).toBe('1200px')
  })

  it('adds a prompt to the draft only while the person is in the drawing', () => {
    const { frame, setDraft, post } = card('hello')
    post({ source: WIDGET_MESSAGE, type: 'prompt', text: 'pick A' })
    expect(setDraft).not.toHaveBeenCalled()
    frame.focus()
    post({ source: WIDGET_MESSAGE, type: 'prompt', text: 'pick A' }, window)
    expect(setDraft).not.toHaveBeenCalled()
    post({ source: WIDGET_MESSAGE, type: 'prompt', text: 'pick A' })
    expect(setDraft).toHaveBeenCalledExactlyOnceWith('hello\npick A')
  })
})
