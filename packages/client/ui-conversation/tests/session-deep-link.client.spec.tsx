// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  parseSessionDeepLink, parseSessionHash, sessionHash, useSessionDeepLink, type SessionDeepLinkSource,
} from '../src/client/skeleton/session-deep-link.ts'

afterEach(cleanup)

describe('session hash', () => {
  it('round-trips session and turn links, including ids that need escaping', () => {
    expect(parseSessionHash(sessionHash('session-1'))).toBe('session-1')
    expect(parseSessionHash(sessionHash('a/b c'))).toBe('a/b c')
    expect(sessionHash('a/b c')).toBe('#/s/a%2Fb%20c')
    expect(sessionHash('a/b c', 4)).toBe('#/s/a%2Fb%20c/t/4')
    expect(parseSessionDeepLink('#/s/session-1')).toEqual({ sessionId: 'session-1' })
    expect(parseSessionDeepLink('#/s/session-1/')).toEqual({ sessionId: 'session-1' })
    expect(parseSessionDeepLink('#/s/a%2Fb%20c/t/4')).toEqual({ sessionId: 'a/b c', turn: 4 })
    expect(parseSessionDeepLink('#/s/s1/t/0/')).toEqual({ sessionId: 's1', turn: 0 })
  })

  it('ignores hashes that are not Session links or are malformed', () => {
    for (const hash of [
      '', '#', '#/x/1', '#/s/', '#/s/a/t/', '#/s/a/t/foo', '#/s/a/t/-1', '#/s/a/x/2', '#/s/%E0%A4%A',
    ]) {
      expect(parseSessionDeepLink(hash), hash).toBeUndefined()
      expect(parseSessionHash(hash), hash).toBeUndefined()
    }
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

  it('preserves a turn suffix while opening a linked Session and drops it only when another Session opens', () => {
    window.history.replaceState(null, '', '/#/s/target/t/3')
    const { hook, openSession, base } = mount({ sessionId: 'default' })
    hook.rerender({ ...base, sessionId: 'default', knows: id => id === 'target', loaded: true })
    expect(openSession).toHaveBeenCalledWith('target')
    expect(window.location.hash).toBe('#/s/target/t/3')
    hook.rerender({ ...base, sessionId: 'target', knows: () => true, loaded: true })
    expect(window.location.hash).toBe('#/s/target/t/3')
    hook.rerender({ ...base, sessionId: 'other', knows: () => true, loaded: true })
    expect(window.location.hash).toBe('#/s/other')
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

  it('clears a stale session hash and does not snap back when remounting onto a blank Session', () => {
    const first = mount({ sessionId: 's1', blank: false, knows: () => true, loaded: true })
    expect(window.location.hash).toBe('#/s/s1')
    // Simulate SessionMaybeEntry unmounting s1 and mounting s2 in the same transition.
    const nextOpenSession = vi.fn()
    const nextProps: SessionDeepLinkSource = {
      sessionId: 's2',
      blank: true,
      knows: () => true,
      loaded: true,
      openSession: nextOpenSession,
    }
    const second = renderHook((props) => { useSessionDeepLink(props) }, { initialProps: nextProps })
    first.hook.unmount()
    expect(nextOpenSession).not.toHaveBeenCalled()
    expect(window.location.hash).toBe('')
    second.unmount()
  })

  it('stays on a newly opened Session when the previous one had rewritten its Turn into the hash', () => {
    const first = mount({ sessionId: 's1', blank: false, knows: () => true, loaded: true })
    // The transcript writes the Turn being read into the hash of the Session on screen.
    window.history.replaceState(null, '', '/#/s/s1/t/3')
    const openSession = vi.fn()
    const second = renderHook((props: SessionDeepLinkSource) => { useSessionDeepLink(props) }, {
      initialProps: { sessionId: 's2', blank: false, knows: () => true, loaded: true, openSession },
    })
    first.hook.unmount()
    expect(openSession).not.toHaveBeenCalled()
    expect(window.location.hash).toBe('#/s/s2')
    second.unmount()
  })
})
