// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useComposerGlide } from '../src/client/skeleton/use-composer-glide.ts'

type Phase = 'settling' | 'hero' | 'active'

function mountCard(top: number, left = 100): { card: HTMLElement; animate: ReturnType<typeof vi.fn> } {
  document.body.innerHTML = '<div data-conversation-scroll><div data-composer-card></div></div>'
  const card = document.querySelector<HTMLElement>('[data-composer-card]')!
  const animate = vi.fn()
  Object.defineProperty(card, 'animate', { value: animate, configurable: true })
  vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({ top, left } as DOMRect)
  return { card, animate }
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('useComposerGlide', () => {
  it('animates the card from its hero position to the docked one on the first turn', () => {
    const { card, animate } = mountCard(400)
    const view = renderHook(({ phase }: { phase: Phase }) => { useComposerGlide(phase) }, {
      initialProps: { phase: 'hero' as Phase },
    })
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({ top: 800, left: 100 } as DOMRect)
    view.rerender({ phase: 'active' })
    expect(animate).toHaveBeenCalledTimes(1)
    const [keyframes, options] = animate.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions]
    expect(keyframes[0]).toEqual({ transform: 'translate(0px, -400px)' })
    expect(keyframes[1]).toEqual({ transform: 'translate(0, 0)' })
    expect(options.duration).toBe(460)
  })

  it('does not animate without a hero measurement, for a negligible move, or between other phases', () => {
    const { card, animate } = mountCard(400)
    const view = renderHook(({ phase }: { phase: Phase }) => { useComposerGlide(phase) }, {
      initialProps: { phase: 'settling' as Phase },
    })
    view.rerender({ phase: 'active' })
    view.rerender({ phase: 'hero' })
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({ top: 401, left: 100 } as DOMRect)
    view.rerender({ phase: 'active' })
    expect(animate).not.toHaveBeenCalled()
  })

  it('stays still under reduced motion and when no card is mounted', () => {
    const { card, animate } = mountCard(400)
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const view = renderHook(({ phase }: { phase: Phase }) => { useComposerGlide(phase) }, {
      initialProps: { phase: 'hero' as Phase },
    })
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({ top: 800, left: 100 } as DOMRect)
    view.rerender({ phase: 'active' })
    expect(animate).not.toHaveBeenCalled()

    document.body.innerHTML = ''
    view.rerender({ phase: 'hero' })
    expect(() => { view.rerender({ phase: 'active' }) }).not.toThrow()
  })

  it('skips the animation on engines without the Web Animations API', () => {
    const { card } = mountCard(400)
    Object.defineProperty(card, 'animate', { value: undefined, configurable: true })
    const view = renderHook(({ phase }: { phase: Phase }) => { useComposerGlide(phase) }, {
      initialProps: { phase: 'hero' as Phase },
    })
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({ top: 800, left: 100 } as DOMRect)
    expect(() => { view.rerender({ phase: 'active' }) }).not.toThrow()
  })

  it('reads no layout while the composer stays docked', () => {
    const { card } = mountCard(400)
    const rect = vi.spyOn(card, 'getBoundingClientRect')
    const query = vi.spyOn(document, 'querySelector')
    const view = renderHook(({ phase }: { phase: Phase }) => { useComposerGlide(phase) }, {
      initialProps: { phase: 'active' as Phase },
    })
    view.rerender({ phase: 'active' })
    view.rerender({ phase: 'settling' })
    view.rerender({ phase: 'active' })
    expect(rect).not.toHaveBeenCalled()
    expect(query).not.toHaveBeenCalled()
  })
})
