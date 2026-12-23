import { afterEach, describe, expect, it, vi } from 'vitest'
import { glideColumn } from '../src/client/chat/follow-glide.ts'

function column(): { element: HTMLElement; animate: ReturnType<typeof vi.fn> } {
  const animate = vi.fn()
  return { element: { animate } as unknown as HTMLElement, animate }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('chat follow glide', () => {
  it('starts the column as low as the scroll advanced and slides it up', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const { element, animate } = column()
    glideColumn(element, 24)
    expect(animate).toHaveBeenCalledWith(
      [{ transform: 'translateY(24px)' }, { transform: 'translateY(0)' }],
      expect.objectContaining({ composite: 'add' }),
    )
  })

  it('leaves unmoved and large jumps immediate', () => {
    const { element, animate } = column()
    glideColumn(element, 0)
    glideColumn(element, 500)
    glideColumn(null, 24)
    expect(animate).not.toHaveBeenCalled()
  })

  it('does not move under reduced motion or without the Web Animations API', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const { element, animate } = column()
    glideColumn(element, 24)
    expect(animate).not.toHaveBeenCalled()
    expect(() => { glideColumn({} as HTMLElement, 24) }).not.toThrow()
  })

  it('animates where no media query API exists', () => {
    vi.stubGlobal('matchMedia', undefined)
    const { element, animate } = column()
    glideColumn(element, 24)
    expect(animate).toHaveBeenCalledOnce()
  })
})
