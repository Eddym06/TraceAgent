// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  parseSessionHash, sessionHash, useSessionDeepLink, type SessionDeepLinkSource,
} from '../src/client/skeleton/session-deep-link.ts'

afterEach(cleanup)

describe('session hash', () => {
  it('round-trips ids, including characters that need escaping', () => {
    expect(parseSessionHash(sessionHash('session-1'))).toBe('session-1')
    expect(parseSessionHash(sessionHash('a/b c'))).toBe('a/b c')
    expect(sessionHash('a/b c')).toBe('#/s/a%2Fb%20c')
  })

  it('ignores hashes that are not Session links or are malformed', () => {
    for (const hash of ['', '#', '#/x/1', '#/s/', '#/s/a/t/2', '#/s/%E0%A4%A']) expect(parseSessionHash(hash), hash).toBeUndefined()
  })
})

describe('useSessionDeepLink', () => {
  beforeEach(() => { window.history.replaceState(null, '', '/?view=mobile') })

  function mount(initial: Partial<SessionDeepLinkSource> = {}) {
    const openSession = vi.fn()
    const base: SessionDeepLinkSource = {
      sessionId: undefined, knows: () => false, loaded: false, blank: false, openSession, ...initial,
    }
    const hook = renderHook((props: SessionDeepLinkSource) => { useSessionDeepLink(props) }, { initialProps: base })
    return { hook, openSession, base }
  }

  it('writes the open Session into the hash without a new history entry and keeps the query', () => {
    const length = window.history.length
    mount({ sessionId: 's1', knows: () => true, loaded: true })
    expect(window.location.hash).toBe('#/s/s1')
    expect(window.location.search).toBe('?view=mobile')
    expect(window.history.length).toBe(length)
  })

  it('does not publish a blank Session', () => {
    mount({ sessionId: 'draft', blank: true })
    expect(window.location.hash).toBe('')
  })

  it('keeps a pasted link while the Session list loads, then opens it', () => {
    window.history.replaceState(null, '', '/#/s/target')
    const { hook, openSession, base } = mount({ sessionId: 'default' })
    expect(openSession).not.toHaveBeenCalled()
    expect(window.location.hash).toBe('#/s/target')
    hook.rerender({ ...base, sessionId: 'default', knows: id => id === 'target', loaded: true })
    expect(openSession).toHaveBeenCalledWith('target')
  })

  it('drops a link to an unknown Session once the list has loaded and then publishes the open one', () => {
    window.history.replaceState(null, '', '/#/s/ghost')
    const { hook, openSession, base } = mount({ sessionId: 's1' })
    hook.rerender({ ...base, sessionId: 's1', knows: id => id === 's1', loaded: true })
    expect(openSession).not.toHaveBeenCalled()
    hook.rerender({ ...base, sessionId: 's2', knows: () => true, loaded: true })
    expect(window.location.hash).toBe('#/s/s2')
  })

  it('opens a Session when the hash changes later', () => {
    const { openSession } = mount({ sessionId: 's1', knows: id => id === 's2', loaded: true })
    act(() => {
      window.history.replaceState(null, '', '/#/s/s2')
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect(openSession).toHaveBeenCalledWith('s2')
  })
})
