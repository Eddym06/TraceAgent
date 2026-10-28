// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { playClose, playOpen } from '../src/client/settings-motion.ts'

type Keyframes = Record<string, string | number>[]

/** An element whose `animate` records its calls, as the Web Animations API would receive them. */
function animated(children = 0) {
  const calls: { frames: Keyframes; options: KeyframeAnimationOptions }[] = []
  const make = (): HTMLElement => {
    const element = document.createElement('div')
    element.animate = (frames: Keyframes, options: KeyframeAnimationOptions) => {
      calls.push({ frames, options })
      return { finished: Promise.resolve() } as unknown as Animation
    }
    return element
  }
  const panel = make()
  for (let i = 0; i < children; i++) panel.append(make())
  return { panel, mask: make(), calls }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('playOpen', () => {
  it('grows the panel from the button, fades the mask, and brings the content in after the bubble', () => {
    vi.stubGlobal('innerWidth', 1000)
    vi.stubGlobal('innerHeight', 800)
    const { panel, mask, calls } = animated(2)
    playOpen(panel, mask, { x: 100, y: 700 })
    expect(calls).toHaveLength(1 + 1 + 2)
    const [panelCall] = calls
    expect(panelCall!.frames[0]).toMatchObject({
      transform: 'translate(-400px, 300px) scale(0.06)',
      opacity: 0,
      borderRadius: '400px',
    })
    expect(panelCall!.frames.at(-1)).toMatchObject({ transform: 'none', opacity: 1, borderRadius: '32px' })
    expect(panelCall!.options.fill).toBe('backwards')
    const content = calls.slice(2)
    expect(content.every(call => call.options.delay === 180)).toBe(true)
  })

  it('only scales a little when something other than the button opened it', () => {
    const { panel, mask, calls } = animated()
    playOpen(panel, mask, undefined)
    expect(calls[0]!.frames[0]).toMatchObject({ transform: 'scale(0.94)', borderRadius: '32px' })
  })

  it('does nothing without the Web Animations API', () => {
    const panel = document.createElement('div')
    const mask = document.createElement('div')
    expect(() => { playOpen(panel, mask, { x: 1, y: 1 }) }).not.toThrow()
  })

  it('does nothing when the user asked for reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const { panel, mask, calls } = animated(1)
    playOpen(panel, mask, { x: 1, y: 1 })
    expect(calls).toHaveLength(0)
  })

  it('animates when the page reports no preference', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const { panel, mask, calls } = animated()
    playOpen(panel, mask, { x: 1, y: 1 })
    expect(calls).toHaveLength(2)
  })
})

describe('playClose', () => {
  it('shrinks the panel back into the button and returns the animation to wait on', async () => {
    vi.stubGlobal('innerWidth', 1000)
    vi.stubGlobal('innerHeight', 800)
    const { panel, mask, calls } = animated()
    const animation = playClose(panel, mask, { x: 500, y: 400 })
    expect(animation).toBeDefined()
    await animation!.finished
    expect(calls).toHaveLength(2)
    expect(calls[1]!.frames.at(-1)).toMatchObject({
      transform: 'translate(0px, 0px) scale(0.06)',
      opacity: 0,
      borderRadius: '400px',
    })
    expect(calls[1]!.options.fill).toBe('forwards')
  })

  it('fades in place when there is no button to return to', () => {
    const { panel, mask, calls } = animated()
    playClose(panel, mask, undefined)
    expect(calls[1]!.frames.at(-1)).toMatchObject({ transform: 'scale(0.94)', borderRadius: '32px' })
  })

  it('returns nothing, so the caller closes at once, when it cannot animate', () => {
    expect(playClose(document.createElement('div'), document.createElement('div'), undefined)).toBeUndefined()
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const { panel, mask } = animated()
    expect(playClose(panel, mask, undefined)).toBeUndefined()
  })
})
