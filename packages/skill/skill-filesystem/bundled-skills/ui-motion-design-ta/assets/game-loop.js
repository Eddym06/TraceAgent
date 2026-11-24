/**
 * Starter for canvas games and interactive simulations (vanilla ES module).
 * Copy what the project needs; rename freely. Pieces:
 *   createLoop     fixed-timestep loop with pause on hidden tab
 *   fitCanvas      crisp canvas that follows its container size
 *   createInput    keyboard + pointer normalised into named actions
 *   createRng      seeded PRNG (mulberry32)
 *   createPool     allocation-free object pool (particles, bullets)
 *   createSfx      Web Audio synth effects, unlocked by the first gesture
 *   shake          decaying camera-shake offset
 */

/**
 * Fixed-timestep loop: logic runs at `step` seconds, drawing once per frame.
 * @param {{ update(dt:number):void, render(alpha:number):void, step?:number, maxFrame?:number }} opts
 * @returns {{ start():void, stop():void, readonly running:boolean }}
 */
export function createLoop({ update, render, step = 1 / 60, maxFrame = 0.1 }) {
  let raf = 0
  let last = 0
  let acc = 0
  let running = false

  function frame(now) {
    const dt = Math.min((now - last) / 1000, maxFrame)
    last = now
    acc += dt
    while (acc >= step) {
      update(step)
      acc -= step
    }
    render(acc / step)
    raf = requestAnimationFrame(frame)
  }

  function start() {
    if (running) return
    running = true
    last = performance.now()
    acc = 0
    raf = requestAnimationFrame(frame)
  }

  function stop() {
    running = false
    cancelAnimationFrame(raf)
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop()
  })

  return { start, stop, get running() { return running } }
}

/**
 * Size a canvas to its container at devicePixelRatio and keep it in sync.
 * @param {HTMLCanvasElement} canvas
 * @param {(size:{width:number,height:number,dpr:number}) => void} [onResize]
 * @returns {{ ctx: CanvasRenderingContext2D, size: {width:number,height:number,dpr:number}, dispose():void }}
 */
export function fitCanvas(canvas, onResize) {
  const ctx = canvas.getContext('2d')
  const size = { width: 0, height: 0, dpr: 1 }

  function apply() {
    const rect = canvas.getBoundingClientRect()
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    size.width = rect.width
    size.height = rect.height
    size.dpr = dpr
    canvas.width = Math.round(rect.width * dpr)
    canvas.height = Math.round(rect.height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    onResize?.(size)
  }

  const observer = new ResizeObserver(apply)
  observer.observe(canvas)
  apply()
  return { ctx, size, dispose: () => observer.disconnect() }
}

/**
 * Map keys and pointer state to named actions. Reads are polled each update.
 * @param {HTMLElement} target element that receives pointer events (set touch-action:none in CSS)
 * @param {Record<string,string[]>} bindings e.g. { left:['ArrowLeft','KeyA'], jump:['Space','ArrowUp'] }
 */
export function createInput(target, bindings) {
  const down = new Set()
  const pressed = new Set()
  const pointer = { x: 0, y: 0, down: false }
  const byKey = new Map()
  for (const [action, keys] of Object.entries(bindings)) {
    for (const key of keys) byKey.set(key, action)
  }

  const onKeyDown = (event) => {
    const action = byKey.get(event.code)
    if (!action) return
    event.preventDefault()
    if (!down.has(action)) pressed.add(action)
    down.add(action)
  }
  const onKeyUp = (event) => {
    const action = byKey.get(event.code)
    if (action) down.delete(action)
  }
  const onPointer = (event) => {
    const rect = target.getBoundingClientRect()
    pointer.x = event.clientX - rect.left
    pointer.y = event.clientY - rect.top
  }
  const onPointerDown = (event) => {
    target.setPointerCapture?.(event.pointerId)
    pointer.down = true
    pressed.add('pointer')
    onPointer(event)
  }
  const onPointerUp = () => { pointer.down = false }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', () => down.clear())
  target.addEventListener('pointermove', onPointer)
  target.addEventListener('pointerdown', onPointerDown)
  target.addEventListener('pointerup', onPointerUp)
  target.addEventListener('pointercancel', onPointerUp)

  return {
    pointer,
    isDown: (action) => down.has(action),
    /** True once per press; call `endFrame()` after each update. */
    wasPressed: (action) => pressed.has(action),
    endFrame: () => pressed.clear(),
    dispose() {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      target.removeEventListener('pointermove', onPointer)
      target.removeEventListener('pointerdown', onPointerDown)
      target.removeEventListener('pointerup', onPointerUp)
      target.removeEventListener('pointercancel', onPointerUp)
    },
  }
}

/**
 * Seeded PRNG (mulberry32): same seed, same sequence.
 * @param {number} seed
 * @returns {() => number} values in [0, 1)
 */
export function createRng(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Fixed-size pool: no allocation while playing.
 * @template T
 * @param {number} size
 * @param {() => T} make creates one blank item with an `active` flag
 */
export function createPool(size, make) {
  const items = Array.from({ length: size }, make)
  return {
    items,
    /** Returns a free item (marked active) or undefined when the pool is full. */
    spawn() {
      for (const item of items) {
        if (!item.active) {
          item.active = true
          return item
        }
      }
      return undefined
    },
    forEachActive(fn) {
      for (const item of items) if (item.active) fn(item)
    },
    clear() {
      for (const item of items) item.active = false
    },
  }
}

/**
 * Synthesised sound effects, no asset files. The context is created lazily and
 * resumed on the first user gesture, as browsers require.
 * @returns {{ play(kind:'jump'|'coin'|'hit'|'win'|'lose'):void, muted:boolean, toggleMute():boolean }}
 */
export function createSfx() {
  let audio
  const state = { muted: false }

  function context() {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') audio.resume()
    return audio
  }

  function tone({ type = 'square', from, to, time = 0.12, gain = 0.08, delay = 0 }) {
    const ctx = context()
    const start = ctx.currentTime + delay
    const osc = ctx.createOscillator()
    const amp = ctx.createGain()
    const detune = 1 + (Math.random() - 0.5) * 0.1
    osc.type = type
    osc.frequency.setValueAtTime(from * detune, start)
    osc.frequency.exponentialRampToValueAtTime(Math.max(to * detune, 1), start + time)
    amp.gain.setValueAtTime(gain, start)
    amp.gain.exponentialRampToValueAtTime(0.0001, start + time)
    osc.connect(amp).connect(ctx.destination)
    osc.start(start)
    osc.stop(start + time + 0.02)
  }

  const recipes = {
    jump: () => tone({ from: 260, to: 620, time: 0.14 }),
    coin: () => { tone({ type: 'triangle', from: 880, to: 880, time: 0.07 }); tone({ type: 'triangle', from: 1320, to: 1320, time: 0.12, delay: 0.07 }) },
    hit: () => tone({ type: 'sawtooth', from: 220, to: 60, time: 0.2, gain: 0.12 }),
    win: () => [523, 659, 784, 1046].forEach((f, i) => tone({ type: 'triangle', from: f, to: f, time: 0.14, delay: i * 0.1 })),
    lose: () => tone({ type: 'sawtooth', from: 330, to: 80, time: 0.5, gain: 0.1 }),
  }

  return {
    play(kind) { if (!state.muted) recipes[kind]?.() },
    get muted() { return state.muted },
    toggleMute() { state.muted = !state.muted; return state.muted },
  }
}

/**
 * Decaying camera shake. Call `kick(amplitude)` on impact, read `offset(dt)` each frame.
 * Skip entirely when prefers-reduced-motion is set.
 */
export function shake({ decay = 9, max = 14 } = {}) {
  let power = 0
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  return {
    kick(amplitude) { if (!reduce) power = Math.min(max, power + amplitude) },
    offset(dt) {
      power *= Math.exp(-decay * dt)
      if (power < 0.05) { power = 0; return { x: 0, y: 0 } }
      return { x: (Math.random() - 0.5) * 2 * power, y: (Math.random() - 0.5) * 2 * power }
    },
  }
}
