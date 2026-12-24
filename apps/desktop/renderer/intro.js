/** Launch intro: plays the glyph and the name, then waits for Electron to call `leave`. */

import { createGlyphDriver, getGlyphLayout, glyphFrame, glyphMarkup, LOGO_SECONDS } from './intro-glyph.js'

/** Milliseconds from the first letter to the settled name, and that the finished lockup stays before it may leave. */
const NAME_MS = 900
const HOLD_MS = 250
/** Shorter total for a system that asks for reduced motion: the finished mark and name simply appear. */
const REDUCED_MS = 700
const LEAVE_MS = 480

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
const glyph = document.querySelector('#glyph')
const tone = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
document.documentElement.dataset.tone = tone
glyph.innerHTML = glyphMarkup[tone]
const layout = getGlyphLayout()
const driver = createGlyphDriver(glyph.querySelector('svg'), layout)
const show = (t) => { driver.apply(glyphFrame({ mode: 'logo', then: 'beam', t, layout, reducedMotion })) }
const wait = ms => new Promise((resolve) => { setTimeout(resolve, ms) })

/** Draw every frame until the page goes away; resolves when the glyph has finished drawing itself. */
function play() {
  show(0)
  if (reducedMotion) return Promise.resolve()
  return new Promise((resolve) => {
    let start
    const frame = (now) => {
      start ??= now
      const t = (now - start) / 1000
      show(t)
      if (t >= LOGO_SECONDS) resolve()
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
}

window.traceagentIntro = {
  /** Settles once the page covers the window with its own canvas. */
  painted: new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve) }) }),
  /** Settles once the glyph has drawn itself and the name has been shown. */
  played: play().then(() => {
    document.body.classList.add('named')
    return wait(reducedMotion ? REDUCED_MS : NAME_MS + HOLD_MS)
  }),
  /** Fade the page out, revealing the application under it. */
  leave() {
    document.body.classList.add('leaving')
    return wait(LEAVE_MS)
  },
}
