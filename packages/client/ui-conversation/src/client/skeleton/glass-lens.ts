/**
 * Lens engine for glass surfaces. Each `[data-ta-glass]` element gets an SVG filter built for
 * its own size and corner radius, used as its `backdrop-filter`: the backdrop is clear in the
 * middle and bends toward the interior inside a curved bezel along the edge, the way the wall of
 * a thick glass pane refracts what is behind it.
 *
 * The bend comes from a displacement map. For every pixel inside the rounded rectangle the map
 * stores the inward edge normal scaled by a falloff, in the red and green channels (128 = no
 * shift). `buildLensMap` computes it; the filter applies it with `feDisplacementMap`, then lays
 * the soft edge glow from `buildEdgeGlow` over the result.
 *
 * Cost model: a map is built once per distinct (width, height, radius) and shared by every
 * element of that size; resizes are debounced; with nothing changing the engine does no work.
 * Only Chromium renders `url()` filters inside `backdrop-filter`; elsewhere the engine does
 * nothing and the CSS fallback (a hazier fill) applies. Reduced transparency and more contrast
 * also leave the elements unfiltered.
 */

/** Bezel width in CSS pixels: how far from the edge the lens bends. */
const MAX_BEZEL = 28
/** Peak shift as a multiple of the bezel width. */
const STRENGTH = 2
/** Peak opacity of the glow map; the visible opacity is --ta-glass-glow, applied in the filter. */
const GLOW = 1
const MAX_FILTERS = 64
const RESIZE_DEBOUNCE_MS = 140

/** Share of the bezel, from the edge, where the bend stays at full strength. */
const PLATEAU = 0.12

function smooth(t: number): number {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}

/**
 * Builds the RGBA displacement map for a rounded rectangle.
 * @param width - element width in CSS pixels.
 * @param height - element height in CSS pixels.
 * @param radius - corner radius in CSS pixels; clamped to half the shorter side.
 * @param bezel - bezel width in CSS pixels.
 * @returns width * height * 4 bytes; red/green encode the inward shift, blue is 128, alpha 255.
 */
export function buildLensMap(width: number, height: number, radius: number, bezel: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  const hx = width / 2 - r
  const hy = height / 2 - r
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - width / 2
      const py = y + 0.5 - height / 2
      const qx = Math.abs(px) - hx
      const qy = Math.abs(py) - hy
      const sx = px < 0 ? -1 : 1
      const sy = py < 0 ? -1 : 1
      // Outward normal and signed distance of the rounded box (negative inside).
      let nx: number
      let ny: number
      let outside: number
      if (qx > 0 && qy > 0) {
        const length = Math.hypot(qx, qy)
        nx = (sx * qx) / length
        ny = (sy * qy) / length
        outside = length - r
      } else if (qx > qy) {
        nx = sx
        ny = 0
        outside = qx - r
      } else {
        nx = 0
        ny = sy
        outside = qy - r
      }
      const depth = -outside
      let shiftX = 0
      let shiftY = 0
      // The outer edge is a plateau at full strength, so the bend reaches the last pixel, and the
      // anti-aliased band just outside the rounded corner counts as the edge.
      if (depth >= -1.5 && depth < bezel) {
        const falloff = (1 - smooth(Math.max(0, depth - bezel * PLATEAU) / (bezel * (1 - PLATEAU)))) ** 1.5
        // Inward: the edge shows what lies deeper inside the pane.
        shiftX = -nx * falloff
        shiftY = -ny * falloff
      }
      const at = (y * width + x) * 4
      data[at] = 128 + shiftX * 127
      data[at + 1] = 128 + shiftY * 127
      data[at + 2] = 128
      data[at + 3] = 255
    }
  }
  return data
}

/**
 * Builds the RGBA edge glow: white whose opacity follows the same bezel falloff as the bend, so
 * the lens reads on any backdrop, including a flat one where bending shows nothing. It is a soft
 * gradient, never a line.
 * @param width - element width in CSS pixels.
 * @param height - element height in CSS pixels.
 * @param radius - corner radius in CSS pixels; clamped to half the shorter side.
 * @param bezel - bezel width in CSS pixels.
 * @param peak - opacity (0..1) at the very edge.
 * @returns width * height * 4 bytes of non-premultiplied RGBA.
 */
export function buildEdgeGlow(width: number, height: number, radius: number, bezel: number, peak: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  const hx = width / 2 - r
  const hy = height / 2 - r
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const qx = Math.abs(x + 0.5 - width / 2) - hx
      const qy = Math.abs(y + 0.5 - height / 2) - hy
      const depth = r - (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0))
      const at = (y * width + x) * 4
      data[at] = 255
      data[at + 1] = 255
      data[at + 2] = 255
      data[at + 3] = depth >= -1.5 && depth < bezel ? 255 * peak * (1 - smooth(Math.max(0, depth) / bezel)) ** 2 : 0
    }
  }
  return data
}

function supportsRefraction(): boolean {
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands
  return brands?.some(entry => entry.brand === 'Chromium') ?? false
}

interface Applied {
  key: string
}

/**
 * Starts the lens engine under `root`.
 * @param root - element whose subtree is scanned for `[data-ta-glass]` surfaces.
 * @returns a disposer that removes the filters and observers.
 */
export function trackGlassLenses(root: HTMLElement): () => void {
  if (!supportsRefraction()) return () => undefined
  const quiet = window.matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)')
  const probe = document.createElement('canvas').getContext('2d')
  // jsdom and locked-down contexts have no 2D canvas; the lens is decorative.
  if (probe === null || quiet.matches) return () => undefined

  const svgNs = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(svgNs, 'svg')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.position = 'absolute'
  const defs = document.createElementNS(svgNs, 'defs')
  svg.append(defs)
  document.body.append(svg)

  const filters = new Map<string, { node: SVGFilterElement; tint: SVGElement; users: number }>()
  // The glow is brighter on light surfaces than on dark ones; read it from the theme token.
  const glowOpacity = () => String(Number.parseFloat(getComputedStyle(document.body).getPropertyValue('--ta-glass-glow')) || 0.3)
  const applied = new WeakMap<HTMLElement, Applied>()
  const tracked = new WeakSet<HTMLElement>()
  const timers = new WeakMap<HTMLElement, number>()

  const release = (key: string) => {
    const entry = filters.get(key)
    if (entry === undefined) return
    entry.users -= 1
    if (entry.users <= 0 && filters.size > MAX_FILTERS) {
      entry.node.remove()
      filters.delete(key)
    }
  }

  const ensureFilter = (width: number, height: number, radius: number): string => {
    const key = `${String(width)}x${String(height)}r${String(radius)}`
    const existing = filters.get(key)
    if (existing !== undefined) return key
    const bezel = Math.min(MAX_BEZEL, Math.min(width, height) / 2)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    /* v8 ignore next -- the probe context above proved 2D canvases exist. */
    if (context === null) return key
    const image = context.createImageData(width, height)
    image.data.set(buildLensMap(width, height, radius, bezel))
    context.putImageData(image, 0, 0)
    const mapUrl = canvas.toDataURL()
    image.data.set(buildEdgeGlow(width, height, radius, bezel, GLOW))
    context.putImageData(image, 0, 0)
    const glowUrl = canvas.toDataURL()
    const node = document.createElementNS(svgNs, 'filter')
    node.setAttribute('id', `ta-gl-${key}`)
    node.setAttribute('filterUnits', 'userSpaceOnUse')
    node.setAttribute('x', '0')
    node.setAttribute('y', '0')
    node.setAttribute('width', String(width))
    node.setAttribute('height', String(height))
    node.setAttribute('color-interpolation-filters', 'sRGB')
    const map = document.createElementNS(svgNs, 'feImage')
    map.setAttribute('href', mapUrl)
    map.setAttribute('x', '0')
    map.setAttribute('y', '0')
    map.setAttribute('width', String(width))
    map.setAttribute('height', String(height))
    map.setAttribute('preserveAspectRatio', 'none')
    map.setAttribute('result', 'map')
    const displace = document.createElementNS(svgNs, 'feDisplacementMap')
    displace.setAttribute('in', 'SourceGraphic')
    displace.setAttribute('in2', 'map')
    displace.setAttribute('scale', String(Math.round(bezel * STRENGTH * 2)))
    displace.setAttribute('xChannelSelector', 'R')
    displace.setAttribute('yChannelSelector', 'G')
    displace.setAttribute('result', 'bent')
    const glow = document.createElementNS(svgNs, 'feImage')
    glow.setAttribute('href', glowUrl)
    glow.setAttribute('x', '0')
    glow.setAttribute('y', '0')
    glow.setAttribute('width', String(width))
    glow.setAttribute('height', String(height))
    glow.setAttribute('preserveAspectRatio', 'none')
    glow.setAttribute('result', 'glow')
    const tint = document.createElementNS(svgNs, 'feFlood')
    tint.setAttribute('flood-color', '#fff')
    tint.setAttribute('flood-opacity', glowOpacity())
    tint.setAttribute('result', 'tint')
    const shaped = document.createElementNS(svgNs, 'feComposite')
    shaped.setAttribute('in', 'tint')
    shaped.setAttribute('in2', 'glow')
    shaped.setAttribute('operator', 'in')
    shaped.setAttribute('result', 'shaped')
    const over = document.createElementNS(svgNs, 'feBlend')
    over.setAttribute('in', 'shaped')
    over.setAttribute('in2', 'bent')
    over.setAttribute('mode', 'normal')
    node.append(map, displace, glow, tint, shaped, over)
    defs.append(node)
    filters.set(key, { node, tint, users: 0 })
    return key
  }

  const apply = (element: HTMLElement) => {
    if (!element.isConnected) return
    const box = element.getBoundingClientRect()
    const width = Math.round(box.width)
    const height = Math.round(box.height)
    if (width < 8 || height < 8) return
    const radius = Math.round(Math.min(Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0, width / 2, height / 2))
    const key = ensureFilter(width, height, radius)
    const previous = applied.get(element)
    if (previous?.key === key) return
    const entry = filters.get(key)
    if (entry !== undefined) entry.users += 1
    if (previous !== undefined) release(previous.key)
    applied.set(element, { key })
    const blur = element.dataset.taGlass === 'frost' ? 'blur(6px) ' : ''
    const value = `url(#ta-gl-${key}) ${blur}saturate(1.3) brightness(1.05)`
    element.style.setProperty('backdrop-filter', value)
    element.style.setProperty('-webkit-backdrop-filter', value)
  }

  const resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const element = entry.target as HTMLElement
      const pending = timers.get(element)
      if (pending !== undefined) window.clearTimeout(pending)
      // The first measurement applies at once; later ones wait for the resize to settle.
      if (!applied.has(element)) apply(element)
      else timers.set(element, window.setTimeout(() => { apply(element) }, RESIZE_DEBOUNCE_MS))
    }
  })

  const adopt = (element: HTMLElement) => {
    if (tracked.has(element)) return
    tracked.add(element)
    resizeObserver.observe(element)
  }
  const scan = (node: ParentNode) => {
    for (const element of node.querySelectorAll<HTMLElement>('[data-ta-glass]')) adopt(element)
  }
  const mutations = new MutationObserver((records) => {
    for (const record of records) {
      for (const added of record.addedNodes) {
        if (!(added instanceof HTMLElement)) continue
        if (added.matches('[data-ta-glass]')) adopt(added)
        scan(added)
      }
      // A removed surface gives its filter back so a long chat does not keep every size.
      for (const removed of record.removedNodes) {
        if (!(removed instanceof HTMLElement)) continue
        const gone = removed.matches('[data-ta-glass]') ? [removed] : [...removed.querySelectorAll<HTMLElement>('[data-ta-glass]')]
        for (const element of gone) {
          const current = applied.get(element)
          if (current === undefined) continue
          applied.delete(element)
          release(current.key)
        }
      }
    }
  })
  scan(root)
  mutations.observe(root, { childList: true, subtree: true })
  // A theme switch changes the glow opacity of every filter already built.
  const themes = new MutationObserver(() => {
    const value = glowOpacity()
    for (const entry of filters.values()) entry.tint.setAttribute('flood-opacity', value)
  })
  themes.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'data-ta-contrast'] })

  return () => {
    mutations.disconnect()
    themes.disconnect()
    resizeObserver.disconnect()
    svg.remove()
  }
}
