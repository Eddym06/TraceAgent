// @vitest-environment jsdom
/** The body frames the session viewer, starts in the current scheme, and pushes later schemes by message. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { createBrowserBody, viewerUrl, type BrowserBodyProps, type BrowserTheme } from '../src/client/BrowserBody.tsx'
import { BrowserTitle } from '../src/client/BrowserTitle.tsx'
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
    const Body = createBrowserBody(theme.face)
    const { container } = render(<Body {...props('s-1')} />)
    const frame = container.querySelector('iframe')
    expect(frame?.getAttribute('src')).toBe('/_ta/browser/s/s-1/viewer?theme=dark')
    expect(frame?.getAttribute('title')).toBe(en['body.frame'])
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin')
  })

  it('posts a theme change to the frame without reloading it, and stops listening on unmount', () => {
    const theme = themeFace('dark')
    const Body = createBrowserBody(theme.face)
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
    const Body = createBrowserBody(theme.face)
    const { container } = render(<Body {...props('s-2')} />)
    const frame = container.querySelector('iframe') as HTMLIFrameElement
    Object.defineProperty(frame, 'contentWindow', { value: null })
    expect(() => { act(() => { theme.set('dark') }) }).not.toThrow()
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
