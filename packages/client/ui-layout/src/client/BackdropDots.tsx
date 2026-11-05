/**
 * Dot-grid artwork behind the app frame. The dots lean away from the pointer and swell
 * slightly near it, easing back when it leaves. The canvas is a frame child with
 * `pointer-events: none`; it listens on its parent.
 *
 * Cost model: the resting grid is painted once into an offscreen bitmap per size and colour.
 * While the pointer moves, each frame repaints only the square around it (previous and new
 * position) from that bitmap plus the displaced dots inside the radius. When nothing moves no
 * frame is scheduled, and `prefers-reduced-motion` keeps the grid static.
 */
import { useEffect, useRef } from 'react'
import css from './BackdropDots.module.css'

const SPACING = 24
const RADIUS = 150
const PUSH = 15
const DOT = 1.15
const REST_ALPHA = 0.5
/** Dots never move or grow past this many pixels beyond RADIUS. */
const MARGIN = 6
const MAX_RATIO = 2
/** Resting dots this close to the edge of the radius are repainted too, so none stays half erased. */
const EDGE = 3

interface Box { x0: number; y0: number; x1: number; y1: number }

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
    const rest = document.createElement('canvas')
    const restContext = rest.getContext('2d')
    /* v8 ignore next -- a browser that gave the first context gives the second. */
    if (restContext === null) return

    let width = 0
    let height = 0
    let ratio = 1
    let raf: number | null = null
    let resizeRaf: number | null = null
    let color = ''
    // Smoothed pointer and a 0..1 presence that fades in and out.
    let px = 0
    let py = 0
    let tx = 0
    let ty = 0
    let presence = 0
    let target = 0
    // Square repainted last frame; it must be cleaned before the next one.
    let dirty: Box | null = null

    const readColor = () => getComputedStyle(canvas).getPropertyValue('--ta-ink-3').trim() || 'gray'

    const paintRest = () => {
      rest.width = canvas.width
      rest.height = canvas.height
      restContext.setTransform(ratio, 0, 0, ratio, 0, 0)
      restContext.clearRect(0, 0, width, height)
      restContext.fillStyle = color
      restContext.globalAlpha = REST_ALPHA
      restContext.beginPath()
      for (let gy = SPACING / 2; gy < height + SPACING; gy += SPACING) {
        for (let gx = SPACING / 2; gx < width + SPACING; gx += SPACING) {
          restContext.moveTo(gx + DOT, gy)
          restContext.arc(gx, gy, DOT, 0, Math.PI * 2)
        }
      }
      restContext.fill()
    }

    const blitRest = (box: Box | null) => {
      context.setTransform(1, 0, 0, 1, 0, 0)
      if (box === null) {
        context.clearRect(0, 0, canvas.width, canvas.height)
        context.drawImage(rest, 0, 0)
        return
      }
      const sx = Math.floor(box.x0 * ratio)
      const sy = Math.floor(box.y0 * ratio)
      const sw = Math.ceil((box.x1 - box.x0) * ratio)
      const sh = Math.ceil((box.y1 - box.y0) * ratio)
      context.clearRect(sx, sy, sw, sh)
      context.drawImage(rest, sx, sy, sw, sh, sx, sy, sw, sh)
    }

    const boxAround = (x: number, y: number): Box => {
      const reach = RADIUS + PUSH + MARGIN
      return {
        x0: Math.max(0, x - reach),
        y0: Math.max(0, y - reach),
        x1: Math.min(width, x + reach),
        y1: Math.min(height, y + reach),
      }
    }

    const drawActive = (box: Box) => {
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.fillStyle = color
      const reach = (RADIUS + EDGE) * (RADIUS + EDGE)
      const first = Math.max(0, Math.floor((box.x0 - SPACING / 2) / SPACING))
      const firstRow = Math.max(0, Math.floor((box.y0 - SPACING / 2) / SPACING))
      for (let gy = SPACING / 2 + firstRow * SPACING; gy < box.y1; gy += SPACING) {
        for (let gx = SPACING / 2 + first * SPACING; gx < box.x1; gx += SPACING) {
          const dx = gx - px
          const dy = gy - py
          const d2 = dx * dx + dy * dy
          if (d2 >= reach) continue
          const d = Math.sqrt(d2) || 1
          const falloff = Math.max(0, 1 - d / RADIUS)
          const lean = falloff * falloff * PUSH * presence
          context.globalAlpha = REST_ALPHA + falloff * 0.5 * presence
          context.beginPath()
          context.arc(gx + (dx / d) * lean, gy + (dy / d) * lean, DOT + falloff * 1.1 * presence, 0, Math.PI * 2)
          context.fill()
        }
      }
      context.globalAlpha = 1
    }

    const frame = () => {
      const next = presence > 0.002 ? boxAround(px, py) : null
      if (dirty !== null) blitRest(dirty)
      if (next !== null) {
        // Blank the resting dots inside the radius; drawActive paints them again, displaced.
        context.setTransform(1, 0, 0, 1, 0, 0)
        const cx = px * ratio
        const cy = py * ratio
        const r = (RADIUS + EDGE) * ratio
        context.save()
        context.beginPath()
        context.arc(cx, cy, r, 0, Math.PI * 2)
        context.clip()
        context.clearRect(cx - r, cy - r, r * 2, r * 2)
        context.restore()
        drawActive(next)
      }
      dirty = next
    }

    const tick = () => {
      raf = null
      px += (tx - px) * 0.2
      py += (ty - py) * 0.2
      presence += (target - presence) * 0.12
      const settled = Math.abs(tx - px) < 0.3 && Math.abs(ty - py) < 0.3 && Math.abs(target - presence) < 0.004
      if (settled && target === 0) presence = 0
      frame()
      if (!settled) raf = requestAnimationFrame(tick)
    }
    const wake = () => {
      raf ??= requestAnimationFrame(tick)
    }

    const resize = () => {
      resizeRaf = null
      const box = parent.getBoundingClientRect()
      width = box.width
      height = box.height
      ratio = Math.min(MAX_RATIO, window.devicePixelRatio || 1)
      canvas.width = Math.max(1, Math.round(width * ratio))
      canvas.height = Math.max(1, Math.round(height * ratio))
      color = readColor()
      paintRest()
      dirty = null
      blitRest(null)
      if (presence > 0) frame()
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
      }
      target = 1
      wake()
    }
    const onLeave = () => {
      target = 0
      wake()
    }

    const observer = new ResizeObserver(() => {
      resizeRaf ??= requestAnimationFrame(resize)
    })
    observer.observe(parent)
    resize()
    parent.addEventListener('pointermove', onMove, { passive: true })
    parent.addEventListener('pointerleave', onLeave)
    // Theme and contrast switches change the dot colour while the grid is idle; unrelated
    // body attribute writes leave it unchanged and cost one style read.
    const themeObserver = new MutationObserver(() => {
      const next = readColor()
      if (next === color) return
      color = next
      paintRest()
      dirty = null
      blitRest(null)
    })
    themeObserver.observe(document.body, { attributes: true })
    return () => {
      observer.disconnect()
      themeObserver.disconnect()
      parent.removeEventListener('pointermove', onMove)
      parent.removeEventListener('pointerleave', onLeave)
      if (raf !== null) cancelAnimationFrame(raf)
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf)
    }
  }, [])

  return <canvas ref={ref} className={css.dots} aria-hidden="true" />
}
