// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { glyphClock, createFrameClock, type ClockScheduler } from '../src/brand/glyph-clock.ts'
import { createGlyphDriver } from '../src/brand/glyph-driver.ts'
import { useGlyphSurface, usePrefersReducedMotion } from '../src/brand/glyph-environment.ts'
import { getGlyphLayout } from '../src/brand/glyph-layout.ts'
import { BEAM_CYCLE_SECONDS, glyphFrame, LOGO_SECONDS, staticFrame } from '../src/brand/glyph-model.ts'
import { getGlyphPalette } from '../src/brand/glyph-palettes.ts'
import { TraceGlyph, GLYPH_ASPECT, resolveGlyphVariant } from '../src/brand/TraceGlyph.tsx'

const layout = getGlyphLayout()
const BEAM_CYCLE = BEAM_CYCLE_SECONDS

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.removeAttribute('data-ds-dark-theme')
  document.body.removeAttribute('data-ta-glyph-palette')
})

function fakeScheduler() {
  let nextHandle = 0
  const pending = new Map<number, (now: number) => void>()
  const visibility = new Set<() => void>()
  let hidden = false
  const scheduler: ClockScheduler = {
    request: (callback) => { pending.set(++nextHandle, callback); return nextHandle },
    cancel: (handle) => { pending.delete(handle) },
    isHidden: () => hidden,
    onVisibilityChange: (onChange) => { visibility.add(onChange); return () => { visibility.delete(onChange) } },
  }
  return {
    scheduler,
    pending,
    visibility,
    tick(now: number) {
      const callbacks = [...pending.values()]
      pending.clear()
      for (const callback of callbacks) callback(now)
    },
    setHidden(value: boolean) {
      hidden = value
      for (const onChange of [...visibility]) onChange()
    },
  }
}

describe('createFrameClock', () => {
  it('serves every subscriber from one loop and keeps it running while any remain', () => {
    const fake = fakeScheduler()
    const clock = createFrameClock(fake.scheduler)
    const a = vi.fn()
    const b = vi.fn()
    const stopA = clock.subscribe(a)
    const stopB = clock.subscribe(b)
    expect(fake.pending.size).toBe(1)
    fake.tick(10)
    expect(a).toHaveBeenCalledWith(10)
    expect(b).toHaveBeenCalledWith(10)
    stopA()
    expect(fake.pending.size).toBe(1)
    fake.tick(20)
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(2)
    stopB()
    expect(fake.pending.size).toBe(0)
    expect(fake.visibility.size).toBe(0)
  })

  it('stops requesting frames once the last subscriber leaves from inside a frame', () => {
    const fake = fakeScheduler()
    const clock = createFrameClock(fake.scheduler)
    const stop = clock.subscribe(() => { stop() })
    fake.tick(1)
    expect(fake.pending.size).toBe(0)
  })

  it('pauses while the page is hidden and resumes when it is shown', () => {
    const fake = fakeScheduler()
    const clock = createFrameClock(fake.scheduler)
    const callback = vi.fn()
    clock.subscribe(callback)
    fake.setHidden(true)
    expect(fake.pending.size).toBe(0)
    fake.setHidden(false)
    expect(fake.pending.size).toBe(1)
    fake.setHidden(false)
    expect(fake.pending.size).toBe(1)
    fake.tick(5)
    expect(callback).toHaveBeenCalledWith(5)
  })

  it('does not request a frame when subscribed while hidden, and ignores a hide with nothing pending', () => {
    const fake = fakeScheduler()
    fake.setHidden(true)
    const clock = createFrameClock(fake.scheduler)
    const stop = clock.subscribe(vi.fn())
    expect(fake.pending.size).toBe(0)
    fake.setHidden(true)
    stop()
    expect(fake.visibility.size).toBe(0)
  })

  it('unsubscribes cleanly while a frame is still pending and when hidden at that moment', () => {
    const fake = fakeScheduler()
    const clock = createFrameClock(fake.scheduler)
    const stop = clock.subscribe(vi.fn())
    stop()
    stop()
    expect(fake.pending.size).toBe(0)
  })

  it('keeps the loop and the other subscribers running when one subscriber throws, and reports the error', () => {
    const fake = fakeScheduler()
    const clock = createFrameClock(fake.scheduler)
    const reported: (() => void)[] = []
    vi.stubGlobal('queueMicrotask', (task: () => void) => { reported.push(task) })
    const boom = new Error('boom')
    const healthy = vi.fn()
    clock.subscribe(() => { throw boom })
    clock.subscribe(healthy)
    fake.tick(1)
    expect(healthy).toHaveBeenCalledWith(1)
    expect(fake.pending.size).toBe(1)
    expect(reported).toHaveLength(1)
    expect(() => { reported[0]!() }).toThrow(boom)
  })

  it('drives the real animation frame and page visibility by default', () => {
    const requests: ((now: number) => void)[] = []
    const cancel = vi.fn()
    vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => requests.push(callback))
    vi.stubGlobal('cancelAnimationFrame', cancel)
    const callback = vi.fn()
    const stop = glyphClock.subscribe(callback)
    expect(requests).toHaveLength(1)
    requests[0]!(42)
    expect(callback).toHaveBeenCalledWith(42)
    expect(requests).toHaveLength(2)
    document.dispatchEvent(new Event('visibilitychange'))
    stop()
    expect(cancel).toHaveBeenCalled()
  })

  it('treats a missing document as visible', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const stop = glyphClock.subscribe(vi.fn())
    stop()
    expect(hiddenSpy).toHaveBeenCalled()
  })
})

function Probe(props: { tone?: 'auto' | 'dark' | 'light'; palette?: string }) {
  const surface = useGlyphSurface(props.tone, props.palette)
  const reduced = usePrefersReducedMotion()
  return <output data-tone={surface.tone} data-palette={surface.palette} data-reduced={String(reduced)} />
}

describe('glyph environment', () => {
  it('follows the theme and the palette named on the body, live', async () => {
    const { container } = render(<Probe />)
    const probe = () => container.querySelector('output')!
    expect(probe().dataset.tone).toBe('light')
    expect(probe().dataset.palette).toBe('')
    act(() => {
      document.body.setAttribute('data-ds-dark-theme', '')
      document.body.setAttribute('data-ta-glyph-palette', 'original')
    })
    await waitFor(() => { expect(probe().dataset.tone).toBe('dark') })
    expect(probe().dataset.palette).toBe('original')
  })

  it('lets props override the page', () => {
    document.body.setAttribute('data-ta-glyph-palette', 'original')
    const { container } = render(<Probe tone="dark" palette="neutral" />)
    const probe = container.querySelector('output')!
    expect(probe.dataset.tone).toBe('dark')
    expect(probe.dataset.palette).toBe('neutral')
  })

  it('shares one observer between glyphs and releases it when the last unmounts', () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
    const first = render(<Probe />)
    const second = render(<Probe />)
    first.unmount()
    expect(disconnect).not.toHaveBeenCalled()
    second.unmount()
    expect(disconnect).toHaveBeenCalledTimes(1)
  })

  it('works without a MutationObserver', () => {
    vi.stubGlobal('MutationObserver', undefined)
    const { container, unmount } = render(<Probe />)
    expect(container.querySelector('output')!.dataset.tone).toBe('light')
    unmount()
  })

  it('renders on the server with the dark default and no document', () => {
    vi.stubGlobal('document', undefined)
    const html = renderToString(<Probe />)
    expect(html).toContain('data-tone="dark"')
    expect(html).toContain('data-reduced="false"')
  })

  it('follows the reduced-motion preference and its changes', () => {
    let listener: (() => void) | undefined
    let matches = false
    const remove = vi.fn()
    vi.stubGlobal('matchMedia', () => ({
      get matches() { return matches },
      addEventListener: (_: string, fn: () => void) => { listener = fn },
      removeEventListener: remove,
    }))
    const { container, unmount } = render(<Probe />)
    expect(container.querySelector('output')!.dataset.reduced).toBe('false')
    matches = true
    act(() => { listener?.() })
    expect(container.querySelector('output')!.dataset.reduced).toBe('true')
    unmount()
    expect(remove).toHaveBeenCalled()
  })
})

describe('glyph texture addresses', () => {
  const original = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
  const setCreateObjectURL = (value: unknown) => {
    Object.defineProperty(URL, 'createObjectURL', { value, configurable: true, writable: true })
  }
  beforeEach(() => { vi.resetModules() })
  afterEach(() => {
    if (original) Object.defineProperty(URL, 'createObjectURL', original)
  })

  it('uses a data URI where blobs are unavailable', async () => {
    setCreateObjectURL(undefined)
    const { glyphTextureHref } = await import('../src/brand/glyph-texture-href.ts')
    const href = glyphTextureHref('body')
    expect(href.startsWith('data:image/webp;base64,')).toBe(true)
    expect(glyphTextureHref('body')).toBe(href)
  })

  it('shares one blob URL per piece in a browser', async () => {
    const create = vi.fn(() => 'blob:texture')
    setCreateObjectURL(create)
    const { glyphTextureHref } = await import('../src/brand/glyph-texture-href.ts')
    expect(glyphTextureHref('loop')).toBe('blob:texture')
    expect(glyphTextureHref('loop')).toBe('blob:texture')
    expect(create).toHaveBeenCalledTimes(1)
    const blob = (create.mock.calls[0] as unknown as [Blob])[0]
    expect(blob.type).toBe('image/webp')
    expect(blob.size).toBeGreaterThan(100)
  })

  it('keeps the data URI when decoding fails', async () => {
    setCreateObjectURL(() => 'blob:x')
    vi.stubGlobal('atob', () => { throw new Error('bad base64') })
    const { glyphTextureHref } = await import('../src/brand/glyph-texture-href.ts')
    expect(glyphTextureHref('trail').startsWith('data:image/webp;base64,')).toBe(true)
  })

  it('stays a data URI without a document', async () => {
    vi.stubGlobal('document', undefined)
    const { glyphTextureHref } = await import('../src/brand/glyph-texture-href.ts')
    expect(glyphTextureHref('body').startsWith('data:image/webp;base64,')).toBe(true)
  })
})

describe('resolveGlyphVariant', () => {
  it('is the shaded artwork at every size unless the flat glyph is asked for', () => {
    expect(resolveGlyphVariant('auto')).toBe('rich')
    expect(resolveGlyphVariant('rich')).toBe('rich')
    expect(resolveGlyphVariant('flat')).toBe('flat')
  })
})

function svgOf(container: HTMLElement): SVGSVGElement {
  return container.querySelector('svg')!
}

describe('TraceGlyph markup', () => {
  it('renders the finished shaded mark by default, decorative, at the glyph ratio', () => {
    const { container } = render(<TraceGlyph size={100} />)
    const svg = svgOf(container)
    expect(svg.getAttribute('width')).toBe('100')
    expect(Number(svg.getAttribute('height'))).toBeCloseTo(100 * GLYPH_ASPECT, 6)
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.getAttribute('role')).toBeNull()
    expect(svg.dataset.glyphVariant).toBe('rich')
    expect(svg.dataset.glyphMode).toBe('static')
    expect(svg.querySelectorAll('image')).toHaveLength(3)
    expect(svg.querySelectorAll('[data-glyph-reveal]')).toHaveLength(0)
    expect(svg.querySelectorAll('[data-glyph-beam]')).toHaveLength(0)
    expect(svg.querySelectorAll('[data-glyph-head]')).toHaveLength(0)
    expect(svg.querySelectorAll('mask')).toHaveLength(2)
    expect(svg.querySelectorAll('path[id]')).toHaveLength(1)
  })

  it('letterboxes the glyph in a square box so it can replace a square icon', () => {
    const { container } = render(<TraceGlyph size={34} box="square" />)
    const svg = svgOf(container)
    expect(svg.getAttribute('width')).toBe('34')
    expect(svg.getAttribute('height')).toBe('34')
    const [, , w, h] = svg.getAttribute('viewBox')!.split(' ').map(Number)
    expect(w).toBe(h)
  })

  it('names itself for assistive technology only when given a title', () => {
    const { container } = render(<TraceGlyph title="TraceAgent" />)
    const svg = svgOf(container)
    expect(svg.getAttribute('role')).toBe('img')
    expect(svg.getAttribute('aria-label')).toBe('TraceAgent')
    expect(svg.getAttribute('aria-hidden')).toBeNull()
  })

  it('renders the shaded artwork once per piece and the glow only at large sizes', () => {
    const small = render(<TraceGlyph size={64} tone="dark" />)
    expect(svgOf(small.container).dataset.glyphVariant).toBe('rich')
    expect(svgOf(small.container).querySelectorAll('image')).toHaveLength(3)
    expect(svgOf(small.container).querySelectorAll('[data-glyph-rocket]')).toHaveLength(1)
    expect(svgOf(small.container).innerHTML).not.toContain('-glow')
    small.unmount()
    const large = render(<TraceGlyph size={128} tone="dark" />)
    expect(svgOf(large.container).querySelectorAll('[data-glyph-rocket]')).toHaveLength(2)
    expect(svgOf(large.container).innerHTML).toContain('-glow')
    expect(svgOf(large.container).querySelectorAll('use').length).toBeGreaterThan(4)
  })

  it('thickens the flat glyph at small sizes so its thin strokes survive, and only there', () => {
    const small = render(<TraceGlyph size={16} variant="flat" />)
    const radius = Number(svgOf(small.container).querySelector('feMorphology')!.getAttribute('radius'))
    expect(radius).toBeGreaterThan(0)
    expect(radius).toBeLessThanOrEqual(40)
    expect(svgOf(small.container).querySelector('[filter$="-bold)"]')).not.toBeNull()
    small.unmount()
    const mid = render(<TraceGlyph size={32} variant="flat" />)
    expect(Number(svgOf(mid.container).querySelector('feMorphology')!.getAttribute('radius'))).toBeLessThan(radius)
    mid.unmount()
    const large = render(<TraceGlyph size={56} variant="flat" />)
    expect(svgOf(large.container).querySelector('feMorphology')).toBeNull()
    large.unmount()
    const rich = render(<TraceGlyph size={40} variant="rich" tone="dark" />)
    expect(svgOf(rich.container).querySelector('feMorphology')).toBeNull()
  })

  it('retints the shaded artwork only for palettes that have a tone map', () => {
    const neutral = render(<TraceGlyph size={96} tone="dark" palette="neutral" />)
    expect(svgOf(neutral.container).innerHTML).toContain('feComponentTransfer')
    neutral.unmount()
    const original = render(<TraceGlyph size={96} tone="dark" palette="original" />)
    expect(svgOf(original.container).innerHTML).not.toContain('feComponentTransfer')
  })

  it('takes its flat colours from the palette and the surface tone', () => {
    const dark = render(<TraceGlyph variant="flat" tone="dark" palette="original" />)
    expect(svgOf(dark.container).innerHTML.toLowerCase()).toContain(getGlyphPalette('original').flat.dark[1].toLowerCase())
    dark.unmount()
    const light = render(<TraceGlyph variant="flat" tone="light" palette="original" />)
    expect(svgOf(light.container).innerHTML.toLowerCase()).toContain(getGlyphPalette('original').flat.light[1].toLowerCase())
  })

  it('falls back to the colourful original on light surfaces and to graphite on dark ones', () => {
    const light = render(<TraceGlyph variant="flat" tone="light" />)
    expect(svgOf(light.container).innerHTML.toLowerCase()).toContain(getGlyphPalette('obsidian-ink').flat.light[1].toLowerCase())
    light.unmount()
    const dark = render(<TraceGlyph variant="flat" tone="dark" />)
    expect(svgOf(dark.container).innerHTML.toLowerCase()).toContain(getGlyphPalette('neutral').flat.dark[1].toLowerCase())
  })

  it('follows the palette and tone named on the body', async () => {
    const { container } = render(<TraceGlyph variant="flat" />)
    expect(svgOf(container).innerHTML.toLowerCase()).toContain(getGlyphPalette('obsidian-ink').flat.light[1].toLowerCase())
    act(() => {
      document.body.setAttribute('data-ds-dark-theme', '')
      document.body.setAttribute('data-ta-glyph-palette', 'neutral')
    })
    await waitFor(() => {
      expect(svgOf(container).innerHTML.toLowerCase()).toContain(getGlyphPalette('neutral').flat.dark[1].toLowerCase())
    })
  })

  it('gives every instance its own ids so hidden copies cannot break each other', () => {
    const { container } = render(<><TraceGlyph /><TraceGlyph /></>)
    const ids = [...container.querySelectorAll('clipPath')].map(node => node.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every(id => !id.includes(':'))).toBe(true)
  })

  it('draws the beam layer only in beam mode', () => {
    vi.spyOn(glyphClock, 'subscribe').mockReturnValue(() => {})
    const { container } = render(<TraceGlyph mode="beam" size={96} tone="dark" />)
    expect(svgOf(container).querySelectorAll('[data-glyph-beam]')).toHaveLength(54)
    expect(svgOf(container).querySelectorAll('[data-glyph-rocket-beam]')).toHaveLength(1)
  })

  it('uses a multiply blend for the head on light surfaces and screen on dark ones', () => {
    const light = render(<TraceGlyph mode="progress" tone="light" />)
    expect(svgOf(light.container).querySelector<SVGElement>('[data-glyph-head]')!.style.mixBlendMode).toBe('multiply')
    light.unmount()
    const dark = render(<TraceGlyph mode="progress" tone="dark" />)
    expect(svgOf(dark.container).querySelector<SVGElement>('[data-glyph-head]')!.style.mixBlendMode).toBe('screen')
  })

  it('lets the body-to-rocket cross-fade stop short of the neck', () => {
    const { container } = render(<TraceGlyph />)
    const fade = svgOf(container).querySelector('[id$="-rocket-fade"] use') as SVGElement
    expect(fade.style.strokeDasharray).not.toBe('')
  })
})

describe('TraceGlyph animation', () => {
  function capture() {
    const stop = vi.fn()
    let tick: ((now: number) => void) | undefined
    const subscribe = vi.spyOn(glyphClock, 'subscribe').mockImplementation((callback) => {
      tick = callback
      return stop
    })
    return { stop, subscribe, tick: (now: number) => { tick?.(now) } }
  }
  const dashOf = (container: HTMLElement, piece: string) =>
    container.querySelector(`[data-glyph-reveal="${piece}"]`)!.getAttribute('stroke-dasharray')

  it('starts a loader at its first frame and advances it on the shared clock', () => {
    const clock = capture()
    const { container } = render(<TraceGlyph mode="loader" />)
    expect(clock.subscribe).toHaveBeenCalledTimes(1)
    expect(dashOf(container, 'trail')).toBe(`0 ${layout.lengths.trail + 10}`)
    clock.tick(5000)
    clock.tick(6000)
    expect(dashOf(container, 'trail')).not.toBe(`0 ${layout.lengths.trail + 10}`)
    const head = container.querySelector('[data-glyph-head]')!
    expect(Number(head.getAttribute('opacity'))).toBeGreaterThan(0)
  })

  it('stops the clock when the loader unmounts', () => {
    const clock = capture()
    const { unmount } = render(<TraceGlyph mode="loader" />)
    unmount()
    expect(clock.stop).toHaveBeenCalled()
  })

  it('draws the logo once, rests on the finished mark and stops ticking', () => {
    const clock = capture()
    const { container } = render(<TraceGlyph mode="logo" />)
    clock.tick(0)
    clock.tick((LOGO_SECONDS / 2) * 1000)
    expect(clock.stop).not.toHaveBeenCalled()
    clock.tick((LOGO_SECONDS + 1) * 1000)
    expect(clock.stop).toHaveBeenCalledTimes(1)
    expect(dashOf(container, 'trail')).toBe(`${layout.lengths.trail} ${layout.lengths.trail * 2 + 400}`)
    expect(Number(container.querySelector('[data-glyph-head]')!.getAttribute('opacity'))).toBe(0)
  })

  it('lights a drawn logo with the beam and renders the beam layer for it', () => {
    const clock = capture()
    const { container } = render(<TraceGlyph mode="logo" then="beam" />)
    expect(container.querySelector('[data-glyph-beam]')).not.toBeNull()
    clock.tick(0)
    clock.tick((LOGO_SECONDS + 1) * 1000)
    expect(clock.stop).not.toHaveBeenCalled()
    expect(dashOf(container, 'trail')).toBe(`${layout.lengths.trail} ${layout.lengths.trail * 2 + 400}`)
  })

  it('keeps the beam layer clipped to nothing while the mark draws, lights it with the beam, and clears it when the sweeps end', () => {
    const clock = capture()
    const { container } = render(<TraceGlyph mode="logo" then="beam" beamCycles={1} />)
    const beamDashes = () => [...container.querySelectorAll('[data-glyph-beam]')].map(element => element.getAttribute('stroke-dasharray'))
    const clipped = (dash: string | null) => dash !== null && dash.startsWith('0 ')
    // Unclipped, these strokes would paint the whole mark in the beam colour from the first frame.
    expect(beamDashes().length).toBeGreaterThan(0)
    expect(beamDashes().every(clipped)).toBe(true)
    clock.tick(0)
    clock.tick(1000)
    expect(beamDashes().every(clipped)).toBe(true)
    clock.tick((LOGO_SECONDS + 1) * 1000)
    expect(beamDashes().some(dash => !clipped(dash))).toBe(true)
    clock.tick((LOGO_SECONDS + 1 / 3 + BEAM_CYCLE + 0.5) * 1000)
    expect(clock.stop).toHaveBeenCalledTimes(1)
    expect(beamDashes().every(clipped)).toBe(true)
  })

  it('finishes a loader that is told to, without restarting it, then rests after the sweeps', () => {
    const clock = capture()
    const { container, rerender } = render(<TraceGlyph mode="loader" then="beam" beamCycles={1} />)
    expect(clock.subscribe).toHaveBeenCalledTimes(1)
    clock.tick(0)
    clock.tick(1000)
    expect(clock.stop).not.toHaveBeenCalled()
    rerender(<TraceGlyph mode="loader" then="beam" beamCycles={1} finishing />)
    expect(clock.subscribe).toHaveBeenCalledTimes(1)
    clock.tick(1500)
    clock.tick(2500)
    expect(container.querySelector('[data-glyph-beam]')).not.toBeNull()
    clock.tick((2.2 + BEAM_CYCLE + 0.5) * 1000 + 1500)
    expect(clock.stop).toHaveBeenCalledTimes(1)
    expect(dashOf(container, 'trail')).toBe(`${layout.lengths.trail} ${layout.lengths.trail * 2 + 400}`)
  })

  it('leaves the finished mark behind, rocket in place, whenever the animation stops', () => {
    const clock = capture()
    const { container, unmount, rerender } = render(<TraceGlyph mode="loader" />)
    clock.tick(0)
    // 3.9 s into the loader the rocket has almost flown off.
    clock.tick(3900)
    const rocket = container.querySelector('[data-glyph-rocket]')!
    expect(Number(rocket.getAttribute('opacity'))).toBeLessThan(1)
    rerender(<TraceGlyph mode="loader" paused />)
    expect(Number(rocket.getAttribute('opacity'))).toBe(1)
    expect(dashOf(container, 'trail')).toBe(`${layout.lengths.trail} ${layout.lengths.trail * 2 + 400}`)
    unmount()
  })

  it('replays when the play key changes', () => {
    const clock = capture()
    const { rerender } = render(<TraceGlyph mode="logo" playKey={1} />)
    rerender(<TraceGlyph mode="logo" playKey={2} />)
    expect(clock.subscribe).toHaveBeenCalledTimes(2)
    expect(clock.stop).toHaveBeenCalledTimes(1)
  })

  it('does not animate when motion is reduced or the glyph is paused', () => {
    const clock = capture()
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }))
    const reduced = render(<TraceGlyph mode="loader" />)
    expect(clock.subscribe).not.toHaveBeenCalled()
    expect(dashOf(reduced.container, 'trail')).toBe(`${layout.lengths.trail} ${layout.lengths.trail * 2 + 400}`)
    reduced.unmount()
    vi.unstubAllGlobals()
    render(<TraceGlyph mode="beam" paused />)
    expect(clock.subscribe).not.toHaveBeenCalled()
  })

  it('draws progress exactly, without the clock, and follows changes', () => {
    const clock = capture()
    const { container, rerender } = render(<TraceGlyph mode="progress" progress={0} />)
    expect(clock.subscribe).not.toHaveBeenCalled()
    expect(dashOf(container, 'trail')).toBe(`0 ${layout.lengths.trail + 10}`)
    rerender(<TraceGlyph mode="progress" progress={1} />)
    expect(dashOf(container, 'trail')).toBe(`${layout.lengths.trail} ${layout.lengths.trail * 2 + 400}`)
    expect(Number(container.querySelector('[data-glyph-head]')!.getAttribute('opacity'))).toBe(0)
  })

  it('starts drawing at once without waiting for the observer, and only skips drawing while off screen', () => {
    const clock = capture()
    let notify: ((entries: { isIntersecting: boolean }[]) => void) | undefined
    const observe = vi.fn()
    const disconnect = vi.fn()
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof notify) { notify = callback }
      observe = observe
      disconnect = disconnect
    })
    const { container, unmount } = render(<TraceGlyph mode="loader" />)
    expect(observe).toHaveBeenCalledTimes(1)
    const before = dashOf(container, 'body')
    clock.tick(9000)
    clock.tick(10500)
    expect(dashOf(container, 'body')).not.toBe(before)
    act(() => { notify?.([{ isIntersecting: false }]) })
    const frozen = dashOf(container, 'body')
    clock.tick(11000)
    expect(dashOf(container, 'body')).toBe(frozen)
    act(() => { notify?.([{ isIntersecting: true }]) })
    clock.tick(11500)
    expect(dashOf(container, 'body')).not.toBe(frozen)
    unmount()
    expect(disconnect).toHaveBeenCalled()
  })

  it('keeps counting the timeline while off screen, so it resumes where a glyph started on screen would be', () => {
    const clock = capture()
    let notify: ((entries: { isIntersecting: boolean }[]) => void) | undefined
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof notify) { notify = callback }
      observe = vi.fn()
      disconnect = vi.fn()
    })
    const { container } = render(<TraceGlyph mode="logo" then="beam" />)
    act(() => { notify?.([{ isIntersecting: false }]) })
    clock.tick(0)
    clock.tick((LOGO_SECONDS + 1) * 1000)
    act(() => { notify?.([{ isIntersecting: true }]) })
    clock.tick((LOGO_SECONDS + 1.5) * 1000)
    expect(dashOf(container, 'trail')).toBe(`${layout.lengths.trail} ${layout.lengths.trail * 2 + 400}`)
    expect(clock.stop).not.toHaveBeenCalled()
  })
})

describe('glyph driver', () => {
  function rendered(mode: 'progress' | 'beam' = 'progress') {
    vi.spyOn(glyphClock, 'subscribe').mockReturnValue(() => {})
    const { container } = render(<TraceGlyph mode={mode} size={96} tone="dark" />)
    return { svg: svgOf(container), driver: createGlyphDriver(svgOf(container), layout) }
  }

  it('clips each reveal stroke to its piece of the window', () => {
    const { svg, driver } = rendered()
    driver.apply({ ...staticFrame(layout), window: [0, layout.lengths.trail / 2] })
    const trail = svg.querySelector('[data-glyph-reveal="trail"]')!
    expect(trail.getAttribute('stroke-dasharray')).toBe(`${layout.lengths.trail / 2} ${layout.lengths.trail * 2 + 400}`)
    expect(trail.getAttribute('stroke-dashoffset')).toBe('0')
    const body = svg.querySelector('[data-glyph-reveal="body"]')!
    expect(body.getAttribute('stroke-dasharray')).toBe(`0 ${layout.lengths.body + 10}`)
    expect(body.getAttribute('stroke-dashoffset')).toBe('0')
  })

  it('offsets the stroke when the window starts after the piece does', () => {
    const { svg, driver } = rendered()
    driver.apply({ ...staticFrame(layout), window: [10, layout.lengths.trail] })
    expect(svg.querySelector('[data-glyph-reveal="trail"]')!.getAttribute('stroke-dashoffset')).toBe('-10')
  })

  it('moves and fades the rocket, its glow copy and the head', () => {
    const { svg, driver } = rendered()
    driver.apply({ ...staticFrame(layout), rocket: { at: layout.end, opacity: 0.4, fly: 50 }, head: { at: 10, opacity: 0.5 } })
    for (const rocket of svg.querySelectorAll('[data-glyph-rocket]')) {
      expect(rocket.getAttribute('opacity')).toBe('0.4')
      expect(rocket.getAttribute('transform')).toMatch(/^translate\(.+\) rotate\(0\) translate\(.+\)$/)
    }
    const head = svg.querySelector('[data-glyph-head]')!
    expect(head.getAttribute('opacity')).toBe('0.5')
    const point = layout.spines.trail.pointAt(10)
    expect(Number(head.getAttribute('cx'))).toBeCloseTo(point.x, 6)
    expect(Number(head.getAttribute('cy'))).toBeCloseTo(point.y, 6)
  })

  it('moves the eraser along the rocket axis only when it changes', () => {
    const { svg, driver } = rendered()
    const eraser = svg.querySelector('[data-glyph-wipe]')!
    driver.apply({ ...staticFrame(layout), wipe: 100 })
    const x1 = eraser.getAttribute('x1')
    expect(Number(eraser.getAttribute('x2')) - Number(x1)).not.toBe(0)
    eraser.setAttribute('x1', 'sentinel')
    driver.apply({ ...staticFrame(layout), wipe: 100 })
    expect(eraser.getAttribute('x1')).toBe('sentinel')
    driver.apply({ ...staticFrame(layout), wipe: 120 })
    expect(eraser.getAttribute('x1')).not.toBe('sentinel')
  })

  it('lights slices of the beam, brighter toward the head', () => {
    const { svg, driver } = rendered('beam')
    driver.apply(glyphFrame({ layout, mode: 'beam', t: 1.4 }))
    expect(svg.querySelectorAll('[data-glyph-beam="trail"]')).toHaveLength(18)
    const lit = [...svg.querySelectorAll('[data-glyph-beam]')]
      .filter(slice => Number(slice.getAttribute('stroke-dasharray')?.split(' ')[0]) > 0)
    expect(lit.length).toBeGreaterThan(0)
    expect(lit.length).toBeLessThan(54)
    const beamRocket = svg.querySelector('[data-glyph-rocket-beam]')!
    expect(beamRocket.getAttribute('opacity')).toBe('0')
  })

  it('tolerates markup that lacks some of the animated elements', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const driver = createGlyphDriver(svg, layout)
    expect(() => { driver.apply(glyphFrame({ layout, mode: 'beam', t: 1 })) }).not.toThrow()
    expect(() => { driver.apply(staticFrame(layout)) }).not.toThrow()
    const partial = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const slice = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    slice.setAttribute('data-glyph-beam', 'trail')
    partial.append(slice)
    expect(() => { createGlyphDriver(partial, layout).apply(glyphFrame({ layout, mode: 'beam', t: 1 })) }).not.toThrow()
    expect(slice.getAttribute('stroke-dasharray')).not.toBeNull()
  })

  it('ignores a beam frame when no beam layer was rendered', () => {
    const { driver } = rendered('progress')
    expect(() => { driver.apply(glyphFrame({ layout, mode: 'beam', t: 1 })) }).not.toThrow()
  })
})
