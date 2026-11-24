// @vitest-environment jsdom
/** The body frames the session viewer, starts in the current scheme, and pushes later schemes by message. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { createBrowserBody, viewerUrl, type BrowserBodyProps, type BrowserTheme } from '../src/client/BrowserBody.tsx'
import { BrowserTitle } from '../src/client/BrowserTitle.tsx'
import { agentBrowserLink, createLinkRequests } from '../src/client/link-requests.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en)

function props(sessionId: string): BrowserBodyProps {
  return { sessionId, t } as unknown as BrowserBodyProps
}

function themeFace(initial: BrowserTheme) {
  let current = initial
  const listeners = new Set<(theme: BrowserTheme) => void>()
  return {
    face: {
      current: () => current,
      subscribe: (listener: (theme: BrowserTheme) => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    set(next: BrowserTheme) {
      current = next
      for (const listener of listeners) listener(next)
    },
    size: () => listeners.size,
  }
}

describe('viewerUrl', () => {
  it('addresses the session viewer with the starting theme and escapes the id', () => {
    expect(viewerUrl('s 1/x', 'light')).toBe('/_ta/browser/s/s%201%2Fx/viewer?theme=light')
  })
})

describe('BrowserBody', () => {
  it('frames the viewer for the session in the current scheme', () => {
    const theme = themeFace('dark')
    const Body = createBrowserBody(theme.face, createLinkRequests())
    const { container } = render(<Body {...props('s-1')} />)
    const frame = container.querySelector('iframe')
    expect(frame?.getAttribute('src')).toBe('/_ta/browser/s/s-1/viewer?theme=dark')
    expect(frame?.getAttribute('title')).toBe(en['body.frame'])
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin')
  })

  it('posts a theme change to the frame without reloading it, and stops listening on unmount', () => {
    const theme = themeFace('dark')
    const Body = createBrowserBody(theme.face, createLinkRequests())
    const { container, unmount } = render(<Body {...props('s-1')} />)
    const frame = container.querySelector('iframe') as HTMLIFrameElement
    const post = vi.fn()
    Object.defineProperty(frame, 'contentWindow', { value: { postMessage: post } })
    act(() => { theme.set('light') })
    expect(post).toHaveBeenLastCalledWith({ type: 'ta-theme', theme: 'light' }, window.location.origin)
    expect(frame.getAttribute('src')).toBe('/_ta/browser/s/s-1/viewer?theme=dark')
    fireEvent.load(frame)
    expect(post).toHaveBeenCalledTimes(2)
    unmount()
    expect(theme.size()).toBe(0)
  })

  it('tolerates a frame with no window yet', () => {
    const theme = themeFace('light')
    const Body = createBrowserBody(theme.face, createLinkRequests())
    const { container } = render(<Body {...props('s-2')} />)
    const frame = container.querySelector('iframe') as HTMLIFrameElement
    Object.defineProperty(frame, 'contentWindow', { value: null })
    expect(() => { act(() => { theme.set('dark') }) }).not.toThrow()
  })
})

describe('BrowserBody links', () => {
  function mount(links = createLinkRequests()) {
    const Body = createBrowserBody(themeFace('dark').face, links)
    const utils = render(<Body {...props('s-1')} />)
    const frame = utils.container.querySelector('iframe') as HTMLIFrameElement
    const post = vi.fn()
    const frameWindow = { postMessage: post }
    Object.defineProperty(frame, 'contentWindow', { value: frameWindow, configurable: true })
    const opens = () => post.mock.calls.filter(([message]) => (message as { type: string }).type === 'ta-open')
    return { ...utils, frame, frameWindow, links, opens }
  }

  it('hands a waiting address to the viewer once its page has loaded, and each later one at once', () => {
    const links = createLinkRequests()
    links.request('https://example.com/first')
    const { frame, opens } = mount(links)
    // The page cannot listen before it loads.
    expect(opens()).toEqual([])
    fireEvent.load(frame)
    expect(opens()).toEqual([[{ type: 'ta-open', url: 'https://example.com/first' }, window.location.origin]])
    expect(links.pending()).toBeUndefined()
    act(() => { links.request('https://example.com/second') })
    expect(opens()).toHaveLength(2)
    fireEvent.load(frame)
    expect(opens()).toHaveLength(2)
  })

  it('opens the address the ordinary way when the agent browser could not take it', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { frameWindow, unmount } = mount()
    const failed = (source: unknown, data: unknown, origin = window.location.origin) => {
      window.dispatchEvent(new MessageEvent('message', { data, origin, source: source as MessageEventSource }))
    }
    failed(frameWindow, { type: 'ta-open-failed', url: 'https://example.com/x' })
    expect(open).toHaveBeenCalledWith('https://example.com/x', '_blank', 'noopener,noreferrer')
    // Other frames, other origins and other messages are not this viewer speaking.
    failed({}, { type: 'ta-open-failed', url: 'https://example.com/y' })
    failed(frameWindow, { type: 'ta-open-failed', url: 'https://example.com/y' }, 'https://elsewhere.test')
    failed(frameWindow, { type: 'ta-theme' })
    failed(frameWindow, { type: 'ta-open-failed', url: 7 })
    failed(frameWindow, null)
    expect(open).toHaveBeenCalledTimes(1)
    unmount()
    failed(frameWindow, { type: 'ta-open-failed', url: 'https://example.com/z' })
    expect(open).toHaveBeenCalledTimes(1)
    open.mockRestore()
  })

  it('opens the page in the user\'s own browser when the viewer asks, but only for http(s) addresses', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { frameWindow, unmount } = mount()
    const ask = (url: unknown) => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'ta-open-external', url },
        origin: window.location.origin,
        source: frameWindow as unknown as MessageEventSource,
      }))
    }
    ask('https://example.com/page')
    expect(open).toHaveBeenCalledWith('https://example.com/page', '_blank', 'noopener,noreferrer')
    ask('javascript:alert(1)')
    ask('file:///C:/secret.txt')
    ask(7)
    expect(open).toHaveBeenCalledTimes(1)
    unmount()
    open.mockRestore()
  })
})

describe('link requests', () => {
  it('keeps only the latest request and forgets it once taken', () => {
    const links = createLinkRequests()
    const heard = vi.fn()
    const stop = links.subscribe(heard)
    links.request('https://a.test/')
    links.request('https://b.test/')
    expect(heard).toHaveBeenCalledTimes(2)
    expect(links.pending()).toEqual({ seq: 2, url: 'https://b.test/' })
    links.take(1)
    expect(links.pending()?.url).toBe('https://b.test/')
    links.take(2)
    expect(links.pending()).toBeUndefined()
    stop()
    links.request('https://c.test/')
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('takes over only a plain click on a link to another site inside a chat turn', () => {
    const host = document.createElement('div')
    host.innerHTML = '<div data-chat-turn="1"><a id="out" href="https://example.com/p"><b id="in">x</b></a>'
      + '<a id="self" href="/local">l</a><a id="mail" href="mailto:a@b.c">m</a></div><a id="away" href="https://example.com/q">q</a>'
    document.body.append(host)
    const click = (id: string, init: MouseEventInit = {}) => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init })
      Object.defineProperty(event, 'target', { value: host.querySelector('#' + id) })
      return agentBrowserLink(event, window.location.origin)
    }
    expect(click('in')).toBe('https://example.com/p')
    expect(click('out', { ctrlKey: true })).toBeUndefined()
    expect(click('out', { metaKey: true })).toBeUndefined()
    expect(click('out', { shiftKey: true })).toBeUndefined()
    expect(click('out', { altKey: true })).toBeUndefined()
    expect(click('out', { button: 1 })).toBeUndefined()
    expect(click('self')).toBeUndefined()
    expect(click('mail')).toBeUndefined()
    expect(click('away')).toBeUndefined()
    const prevented = new MouseEvent('click', { bubbles: true, cancelable: true })
    Object.defineProperty(prevented, 'target', { value: host.querySelector('#out') })
    prevented.preventDefault()
    expect(agentBrowserLink(prevented, window.location.origin)).toBeUndefined()
    const text = new MouseEvent('click')
    Object.defineProperty(text, 'target', { value: document.createTextNode('t') })
    expect(agentBrowserLink(text, window.location.origin)).toBeUndefined()
    host.remove()
  })
})

describe('BrowserTitle', () => {
  it('draws the globe before the title text, sized to the chip line', () => {
    const title = { useTabInfo: () => ({ tab: { title: 'Browser' } }) } as unknown as ComponentProps<typeof BrowserTitle>
    const { container } = render(<BrowserTitle {...title} />)
    expect(container.querySelector('svg')?.getAttribute('width')).toBe('16')
    expect(container.textContent).toBe('Browser')
  })
})
