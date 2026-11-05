/**
 * Refraction filter for floating glass layers. Renders one hidden SVG whose filter bends the
 * backdrop near a layer's edges (a displacement map that is neutral in the middle and
 * ramps toward the borders, like a thick lens rim), and marks the body with
 * `data-ta-refract` so `traceagent-brand.css` can use it in `backdrop-filter`.
 *
 * Only Chromium accepts `url()` in `backdrop-filter`; other engines never receive the
 * attribute and keep the plain blur. The map is a static 100x100 SVG stretched over the
 * layer, so no per-size work happens, and the filter is applied to menus and popups only.
 */
import { useLayoutEffect } from 'react'

/** Displacement strength in CSS pixels at the very edge of a layer. */
const SCALE = 26

const MAP = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" preserveAspectRatio="none">',
  '<defs>',
  '<linearGradient id="x" x1="0" x2="1" y1="0" y2="0">',
  '<stop offset="0" stop-color="rgb(0,0,0)"/><stop offset=".16" stop-color="rgb(128,0,0)"/>',
  '<stop offset=".84" stop-color="rgb(128,0,0)"/><stop offset="1" stop-color="rgb(255,0,0)"/>',
  '</linearGradient>',
  '<linearGradient id="y" x1="0" x2="0" y1="0" y2="1">',
  '<stop offset="0" stop-color="rgb(0,0,0)"/><stop offset=".22" stop-color="rgb(0,128,0)"/>',
  '<stop offset=".78" stop-color="rgb(0,128,0)"/><stop offset="1" stop-color="rgb(0,255,0)"/>',
  '</linearGradient>',
  '</defs>',
  '<rect width="100" height="100" fill="#000"/>',
  '<rect width="100" height="100" fill="url(#x)"/>',
  '<rect width="100" height="100" fill="url(#y)" style="mix-blend-mode:screen"/>',
  '</svg>',
].join('')

const MAP_HREF = `data:image/svg+xml;utf8,${encodeURIComponent(MAP)}`

/** Whether this engine renders `url()` filters inside `backdrop-filter`. */
function supportsRefraction(): boolean {
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands
  return brands?.some(entry => entry.brand === 'Chromium') ?? false
}

/** Hidden SVG with the `ta-lg-refract` filter; mount once, inside the app frame. */
export function LiquidGlassDefs() {
  // Layout effect: the attribute is in place before the first paint, so the glass never appears late.
  useLayoutEffect(() => {
    if (!supportsRefraction()) return
    document.body.dataset.taRefract = ''
    return () => { delete document.body.dataset.taRefract }
  }, [])

  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute' }}>
      <filter id="ta-lg-refract" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feImage href={MAP_HREF} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="map" />
        <feDisplacementMap in="SourceGraphic" in2="map" scale={SCALE} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  )
}
