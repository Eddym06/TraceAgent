/**
 * Dot-grid artwork behind the app frame. The dots lean away from the pointer and swell
 * slightly near it, easing back when it leaves. The canvas is a frame child with
 * `pointer-events: none`; it listens on its parent. Frames are only drawn while something
 * moves, and `prefers-reduced-motion` keeps the grid static.
 */
import { useEffect, useRef } from 'react'
import css from './BackdropDots.module.css'

const SPACING = 24
const RADIUS = 150
const PUSH = 15
const DOT = 1.15

/** Canvas with the interactive dot grid; mount it as a child of the frame element. */
export function BackdropDots() {
  const ref = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = ref.current
    /* v8 ignore next -- the ref is attached by effect time: the canvas renders unconditionally. */
    if (canvas === null) return
    const parent = canvas.parentElement
    const context = canvas.getContext('2d')
    // jsdom has no canvas context; the artwork is decorative.
    if (parent === null || context === null) return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let width = 0
    let height = 0
    let ratio = 1
    let raf: number | null = null
    let color = ''
    // Smoothed pointer and a 0..1 presence that fades in and out.
    let px = 0
    let py = 0
    let tx = 0
    let ty = 0
    let presence = 0
    let target = 0

    const resolveColor = () => {
      color = getComputedStyle(canvas).getPropertyValue('--ta-ink-3').trim() || 'gray'
    }

    const draw = () => {
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, width, height)
      context.fillStyle = color
      const reach = RADIUS * RADIUS
      for (let gy = SPACING / 2; gy < height + SPACING; gy += SPACING) {
        for (let gx = SPACING / 2; gx < width + SPACING; gx += SPACING) {
          const dx = gx - px
          const dy = gy - py
          const d2 = dx * dx + dy * dy
          let x = gx
          let y = gy
          let size = DOT
          let alpha = 0.5
          if (presence > 0.002 && d2 < reach) {
            const d = Math.sqrt(d2) || 1
            const falloff = 1 - d / RADIUS
            const lean = falloff * falloff * PUSH * presence
            x += (dx / d) * lean
            y += (dy / d) * lean
            size += falloff * 1.1 * presence
            alpha += falloff * 0.5 * presence
          }
          context.globalAlpha = alpha
          context.beginPath()
          context.arc(x, y, size, 0, Math.PI * 2)
          context.fill()
        }
      }
      context.globalAlpha = 1
    }

    const tick = () => {
      raf = null
      px += (tx - px) * 0.2
      py += (ty - py) * 0.2
      presence += (target - presence) * 0.12
      draw()
      const settled = Math.abs(tx - px) < 0.3 && Math.abs(ty - py) < 0.3 && Math.abs(target - presence) < 0.004
      if (settled && target === 0) {
        presence = 0
        draw()
      } else if (!settled || target > 0) {
        // Keep animating while the pointer is present or still easing out.
        if (!settled) raf = requestAnimationFrame(tick)
      }
    }
    const wake = () => {
      raf ??= requestAnimationFrame(tick)
    }

    const resize = () => {
      const box = parent.getBoundingClientRect()
      width = box.width
      height = box.height
      ratio = window.devicePixelRatio || 1
      canvas.width = Math.max(1, Math.round(width * ratio))
      canvas.height = Math.max(1, Math.round(height * ratio))
      resolveColor()
      draw()
    }

    const onMove = (event: PointerEvent) => {
      if (motion.matches) return
      // A column drag owns its own animation frame; the dots wait until the pointer is free.
      if (event.target instanceof Element && event.target.closest('[data-side]') !== null) return
      const box = parent.getBoundingClientRect()
      tx = event.clientX - box.left
      ty = event.clientY - box.top
      if (target === 0) {
        px = tx
        py = ty
        resolveColor()
      }
      target = 1
      wake()
    }
    const onLeave = () => {
      target = 0
      wake()
    }

    const observer = new ResizeObserver(resize)
    observer.observe(parent)
    resize()
    parent.addEventListener('pointermove', onMove, { passive: true })
    parent.addEventListener('pointerleave', onLeave)
    // Theme and contrast switches change the dot colour while the grid is idle.
    const themeObserver = new MutationObserver(() => { resolveColor(); draw() })
    themeObserver.observe(document.body, { attributes: true })
    return () => {
      observer.disconnect()
      themeObserver.disconnect()
      parent.removeEventListener('pointermove', onMove)
      parent.removeEventListener('pointerleave', onLeave)
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [])

  return <canvas ref={ref} className={css.dots} aria-hidden="true" />
}
