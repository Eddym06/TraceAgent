import { useId, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { glyphClock } from './glyph-clock.ts'
import { createGlyphDriver } from './glyph-driver.ts'
import { useGlyphSurface, usePrefersReducedMotion } from './glyph-environment.ts'
import {
  GLYPH_OUTLINES, GLYPH_PIECES, GLYPH_SPINES, GLYPH_STROKE_WIDTH, GLYPH_VIEWBOX, type GlyphPiece,
} from './glyph-geometry.ts'
import { getGlyphLayout } from './glyph-layout.ts'
import {
  BEAM_STEPS, glyphFrame, isSettled, NO_WIPE, staticFrame, type GlyphMode, type GlyphThen,
} from './glyph-model.ts'
import { getGlyphPalette, type GlyphPaletteName, type GlyphTone } from './glyph-palettes.ts'
import { GLYPH_TEXTURES } from './glyph-textures.ts'
import { glyphTextureHref } from './glyph-texture-href.ts'

/** Shaded artwork (`rich`) or a single gradient (`flat`). */
export type GlyphVariant = 'auto' | 'rich' | 'flat'

/** Height-to-width ratio of the glyph's own frame. */
export const GLYPH_ASPECT = GLYPH_VIEWBOX.height / GLYPH_VIEWBOX.width

/** From this width the soft glow around the rich variant is worth its cost. */
const GLYPH_GLOW_MIN_SIZE = 96

/** Below this width the flat glyph is thickened, because its thin strokes would otherwise vanish. */
export const GLYPH_BOLD_BELOW_SIZE = 56

/** Thickening in px per side, and the most it may add in view-box units. */
const GLYPH_BOLD_PX = 0.45
const GLYPH_BOLD_MAX = 40

/** Props of {@link TraceGlyph}. */
export interface TraceGlyphProps {
  /** Behaviour; see {@link GlyphMode}. Defaults to the finished mark. */
  mode?: GlyphMode | undefined
  /** Fraction drawn, 0 to 1, for `mode="progress"`. */
  progress?: number | undefined
  /** Width in px; the height follows the glyph's own ratio unless `box="square"`. */
  size?: number | undefined
  /** `wide` keeps the glyph's own ratio; `square` letterboxes it in a `size` × `size` box so it can replace a square icon. */
  box?: 'wide' | 'square' | undefined
  /** Registered palette name; omitted follows `<body data-ta-glyph-palette>`, then the default. */
  palette?: GlyphPaletteName | undefined
  /** Surface the glyph sits on; `auto` follows the theme. */
  tone?: 'auto' | GlyphTone | undefined
  /** `auto` is `rich`: the shaded artwork at every size. `flat` is for places that cannot carry shading, such as a favicon. */
  variant?: GlyphVariant | undefined
  /** What follows the draw of `logo` and `loader`: the beam lights the finished mark. */
  then?: GlyphThen | undefined
  /** How many beam sweeps run before the mark rests; omitted, they repeat for as long as the glyph is shown. */
  beamCycles?: number | undefined
  /**
   * Tells a `loader` that its work is done. It never stops part-way: it finishes the mark and then hands over
   * to the beam given by `then`. Without `then` it settles on the finished mark.
   */
  finishing?: boolean | undefined
  /** Change it to replay a one-shot mode (`logo`). */
  playKey?: string | number | undefined
  /** Freeze on the finished mark; for hosts that want to stop motion themselves. */
  paused?: boolean | undefined
  /** Accessible name; omitted marks the glyph decorative (`aria-hidden`). */
  title?: string | undefined
  /** Extra class for layout placement. */
  className?: string | undefined
}

/**
 * Pick the variant to render.
 * @param variant - the requested variant.
 * @returns `rich` unless `flat` was asked for.
 */
export function resolveGlyphVariant(variant: GlyphVariant): 'rich' | 'flat' {
  return variant === 'flat' ? 'flat' : 'rich'
}

const FRAME_X = GLYPH_VIEWBOX.x
const FRAME_Y = GLYPH_VIEWBOX.y
const FRAME_W = GLYPH_VIEWBOX.width
const FRAME_H = GLYPH_VIEWBOX.height

/** Mask region shared by every mask; covers the source image. */
const MASK_REGION = { maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: 1300, height: 1300 } as const

/** Half-plane that keeps the body piece to the left of the neck diagonal. */
const BODY_HALF_PLANE = '0,0 469,0 1469,1000 0,1000'

/** Dash string that shows only `[from, to]` of a path of the given length. */
function dash(length: number, from: number, to: number): { strokeDasharray: string; strokeDashoffset: number } {
  return { strokeDasharray: `${to - from} ${length * 2 + 400}`, strokeDashoffset: -from }
}

interface PiecesProps {
  /** Per-instance id prefix. */
  id: string
  /** Which masks the pieces use; `none` draws the finished artwork with no reveal masks. */
  masks: 'art' | 'beam' | 'none'
  /** Whether the rocket sits behind the eraser mask that consumes it during a launch. */
  eraser: boolean
  /** Marks the rocket group for the driver. */
  rocket: 'data-glyph-rocket' | 'data-glyph-rocket-beam'
  /** Fill each piece is painted with. */
  fill: (piece: GlyphPiece) => ReactNode
}

/** The four stacked layers of the artwork: right lobe, left lobe, rocket, trail. */
function Pieces({ id, masks, eraser, rocket, fill }: PiecesProps) {
  const mask = (piece: GlyphPiece) => masks === 'none' ? undefined : `url(#${id}-${masks === 'art' ? 'reveal' : 'beam'}-${piece})`
  const rocketAttr = { [rocket]: '' }
  return (
    <>
      <g clipPath={`url(#${id}-clip-loop)`}><g mask={mask('loop')}>{fill('loop')}</g></g>
      <g clipPath={`url(#${id}-clip-body)`}>
        <g clipPath={`url(#${id}-body-half)`}>
          <g mask={`url(#${id}-body-trim)`}><g mask={mask('body')}>{fill('body')}</g></g>
        </g>
      </g>
      <g {...rocketAttr}>
        <g mask={eraser ? `url(#${id}-rocket-eraser)` : undefined}>
          <g clipPath={`url(#${id}-clip-body)`}>
            <g mask={`url(#${id}-rocket-fade)`}>{fill('body')}</g>
          </g>
        </g>
      </g>
      <g clipPath={`url(#${id}-clip-trail)`}><g mask={mask('trail')}>{fill('trail')}</g></g>
    </>
  )
}

/**
 * The TraceAgent glyph: one stroke that leaves a wake, crosses itself in a loop
 * and ends as a rocket. One component serves as the logo, the loader, the beam
 * and a progress meter, so the mark and the app's motion are the same object.
 *
 * Animation runs on one shared clock, only while the glyph is on screen and the
 * tab is visible, and `prefers-reduced-motion` shows the finished mark instead.
 * Colour comes from a registered palette and follows the theme.
 * @param props - see {@link TraceGlyphProps}.
 * @returns the glyph svg.
 */
export function TraceGlyph({
  mode = 'static',
  progress = 0,
  size = 24,
  box = 'wide',
  palette: paletteProp,
  tone: toneProp = 'auto',
  variant = 'auto',
  then,
  beamCycles,
  finishing = false,
  playKey,
  paused = false,
  title,
  className,
}: TraceGlyphProps) {
  const id = `tg${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const svgRef = useRef<SVGSVGElement>(null)
  const layout = useMemo(getGlyphLayout, [])
  const surface = useGlyphSurface(toneProp, paletteProp)
  const reducedMotion = usePrefersReducedMotion()
  const tone = surface.tone
  const palette = getGlyphPalette(surface.palette, tone)
  const resolved = resolveGlyphVariant(variant)
  const rich = resolved === 'rich'
  const glow = rich && size >= GLYPH_GLOW_MIN_SIZE
  const bold = rich || size >= GLYPH_BOLD_BELOW_SIZE ? 0 : Math.min(GLYPH_BOLD_MAX, GLYPH_BOLD_PX * GLYPH_VIEWBOX.width / size)
  const showBeam = (mode === 'beam' || (then === 'beam' && (mode === 'logo' || mode === 'loader'))) && !reducedMotion && !paused
  /** The loader is told to finish through a ref, so doing so does not restart its animation. */
  const finishingRef = useRef(finishing)
  finishingRef.current = finishing
  /** The finished mark needs none of the masks that reveal, erase or light the stroke. */
  const dynamic = mode !== 'static'
  const artMasks = dynamic ? 'art' : 'none'
  const animated = mode === 'logo' || mode === 'loader' || mode === 'beam'
  const live = animated && !reducedMotion && !paused

  useLayoutEffect(() => {
    if (!dynamic) return undefined
    const svg = svgRef.current as SVGSVGElement
    const driver = createGlyphDriver(svg, layout)
    // `settleAt` is when a loader was told to finish; until then it is absent and the loader keeps looping.
    let settleAt: number | undefined
    // `progress` is data, not decoration, so it ignores reduced motion; every other mode rests when not live.
    const frameAt = (t: number) => glyphFrame({ mode, t, progress, layout, reducedMotion: !live, then, beamCycles, settleAt })
    driver.apply(frameAt(0))
    // Whatever stops the animation, the mark is left finished: never with the rocket or the stroke part-way.
    if (!live) return undefined

    // The timeline starts at the first frame after mounting, drawn or not: the observer only skips drawing
    // while the glyph is off screen, so the draw never waits for it to answer.
    let visible = true
    let startedAt: number | undefined
    const watcher = typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver((entries) => { visible = entries.some(entry => entry.isIntersecting) })
    watcher?.observe(svg)
    const stop = glyphClock.subscribe((now) => {
      startedAt ??= now
      if (!visible) return
      const t = (now - startedAt) / 1000
      if (finishingRef.current) settleAt ??= t
      if (isSettled(mode, t, { then, beamCycles, settleAt })) {
        driver.apply(staticFrame(layout))
        stop()
        return
      }
      driver.apply(frameAt(t))
    })
    return () => {
      stop()
      watcher?.disconnect()
      driver.apply(staticFrame(layout))
    }
  }, [layout, mode, progress, live, playKey, rich, showBeam, then, beamCycles])

  const bodyLength = layout.lengths.body
  const fadeFrom = layout.neck - 180
  const fade = dash(bodyLength, fadeFrom, layout.neck - 30)
  const trim = dash(bodyLength, fadeFrom, layout.neck - 26)
  const flatStops = palette.flat[tone]
  const [headMid, headEdge] = palette.head[tone]
  const height = box === 'square' ? size : size * GLYPH_ASPECT
  const viewBox = box === 'square'
    ? `${FRAME_X} ${FRAME_Y - (FRAME_W - FRAME_H) / 2} ${FRAME_W} ${FRAME_W}`
    : `${FRAME_X} ${FRAME_Y} ${FRAME_W} ${FRAME_H}`
  const blend = tone === 'dark' ? 'screen' : 'multiply'

  const fillFor = (piece: GlyphPiece): ReactNode => rich
    ? <use href={`#${id}-texture-${piece}`} />
    : <rect x={FRAME_X} y={FRAME_Y} width={FRAME_W} height={FRAME_H} fill={`url(#${id}-flat)`} />
  const beamFill = (): ReactNode => (
    <rect x={FRAME_X} y={FRAME_Y} width={FRAME_W} height={FRAME_H} fill={palette.beam[tone]} />
  )

  return (
    <svg
      ref={svgRef}
      width={size}
      height={height}
      className={className}
      viewBox={viewBox}
      xmlns="http://www.w3.org/2000/svg"
      overflow="visible"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      data-glyph-variant={resolved}
      data-glyph-mode={mode}
      style={{ pointerEvents: 'none' }}
    >
      <defs>
        {GLYPH_PIECES.map(piece => (
          <clipPath key={piece} id={`${id}-clip-${piece}`}>
            <path clipRule="evenodd" d={GLYPH_OUTLINES[piece]} />
          </clipPath>
        ))}
        <clipPath id={`${id}-body-half`}><polygon points={BODY_HALF_PLANE} /></clipPath>
        {/* Each spine is written once; masks reference it, so a beam's dozens of strokes share one path. */}
        {GLYPH_PIECES.filter(piece => dynamic || piece === 'body').map(piece => (
          <path key={piece} id={`${id}-spine-${piece}`} d={GLYPH_SPINES[piece]} />
        ))}

        {rich && GLYPH_PIECES.map((piece) => {
          const texture = GLYPH_TEXTURES[piece]
          return (
            <image
              key={piece}
              id={`${id}-texture-${piece}`}
              href={glyphTextureHref(piece)}
              x={texture.x}
              y={texture.y}
              width={texture.width}
              height={texture.height}
              preserveAspectRatio="none"
            />
          )
        })}
        {!rich && (
          <linearGradient
            id={`${id}-flat`}
            gradientUnits="userSpaceOnUse"
            x1={FRAME_X}
            y1={FRAME_Y}
            x2={FRAME_X + FRAME_W}
            y2={FRAME_Y + FRAME_H}
          >
            <stop offset="0" stopColor={flatStops[0]} />
            <stop offset="0.5" stopColor={flatStops[1]} />
            <stop offset="1" stopColor={flatStops[2]} />
          </linearGradient>
        )}

        {/* Cross-fade where the body stops being a stroke and becomes the rocket. */}
        <linearGradient
          id={`${id}-fade`}
          gradientUnits="userSpaceOnUse"
          x1={layout.fade.from.x}
          y1={layout.fade.from.y}
          x2={layout.fade.to.x}
          y2={layout.fade.to.y}
        >
          <stop offset="0" stopColor="#000" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        <mask id={`${id}-rocket-fade`} {...MASK_REGION}>
          <polygon points="380,0 1600,0 1600,1220" fill="#fff" />
          <use href={`#${id}-spine-body`} fill="none" stroke={`url(#${id}-fade)`} strokeWidth="74" strokeLinecap="butt" style={fade} />
        </mask>
        <mask id={`${id}-body-trim`} {...MASK_REGION}>
          <polygon points="0,0 380,0 1600,1220 0,1220" fill="#fff" />
          <use href={`#${id}-spine-body`} fill="none" stroke="#fff" strokeWidth="74" strokeLinecap="butt" style={trim} />
        </mask>

        {/* Eraser that consumes the rocket from tail to tip while it launches. */}
        {dynamic && (
          <linearGradient
            id={`${id}-eraser`}
            data-glyph-wipe=""
            gradientUnits="userSpaceOnUse"
            x1={NO_WIPE}
            y1={NO_WIPE}
            x2={NO_WIPE + 40}
            y2={NO_WIPE}
          >
            <stop offset="0" stopColor="#000" />
            <stop offset="1" stopColor="#fff" />
          </linearGradient>
        )}
        {dynamic && (
          <mask id={`${id}-rocket-eraser`} maskUnits="userSpaceOnUse" x={-500} y={-500} width={2500} height={2500}>
            <rect x={-500} y={-500} width={2500} height={2500} fill={`url(#${id}-eraser)`} />
          </mask>
        )}

        {/* Reveal masks: a stroke along each spine, clipped by the driver, uncovers the artwork. */}
        {dynamic && GLYPH_PIECES.map(piece => (
          <mask key={piece} id={`${id}-reveal-${piece}`} {...MASK_REGION}>
            <use
              href={`#${id}-spine-${piece}`}
              data-glyph-reveal={piece}
              fill="none"
              stroke="#fff"
              strokeWidth={GLYPH_STROKE_WIDTH[piece]}
              strokeLinecap="butt"
            />
          </mask>
        ))}
        {showBeam && GLYPH_PIECES.map(piece => (
          <mask key={piece} id={`${id}-beam-${piece}`} {...MASK_REGION}>
            <g filter={`url(#${id}-soft)`}>
              {BEAM_STEPS.map(opacity => (
                <use
                  key={opacity}
                  href={`#${id}-spine-${piece}`}
                  data-glyph-beam={piece}
                  fill="none"
                  stroke="#fff"
                  strokeOpacity={opacity}
                  strokeWidth={GLYPH_STROKE_WIDTH[piece]}
                  strokeLinecap="butt"
                />
              ))}
            </g>
          </mask>
        ))}

        {dynamic && (
          <radialGradient id={`${id}-head`}>
            <stop offset="0" stopColor="#fff" stopOpacity="0.95" />
            <stop offset="0.25" stopColor={headMid} stopOpacity="0.55" />
            <stop offset="1" stopColor={headEdge} stopOpacity="0" />
          </radialGradient>
        )}
        {showBeam && (
          <filter id={`${id}-soft`} filterUnits="userSpaceOnUse" x={0} y={0} width={1300} height={1300}>
            <feGaussianBlur stdDeviation="10" />
          </filter>
        )}
        {glow && (
          <filter id={`${id}-glow`} x="-10%" y="-10%" width="120%" height="120%">
            <feGaussianBlur stdDeviation="12" />
          </filter>
        )}
        {bold > 0 && (
          <filter id={`${id}-bold`} x="-10%" y="-10%" width="120%" height="120%">
            <feMorphology operator="dilate" radius={bold} />
          </filter>
        )}
        {rich && palette.toneMap && (
          <filter id={`${id}-tone`} colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values=".30 .55 .15 0 0  .30 .55 .15 0 0  .30 .55 .15 0 0  0 0 0 1 0" />
            <feComponentTransfer>
              <feFuncR type="table" tableValues={palette.toneMap.r.join(' ')} />
              <feFuncG type="table" tableValues={palette.toneMap.g.join(' ')} />
              <feFuncB type="table" tableValues={palette.toneMap.b.join(' ')} />
            </feComponentTransfer>
          </filter>
        )}
      </defs>

      <g filter={rich && palette.toneMap ? `url(#${id}-tone)` : bold > 0 ? `url(#${id}-bold)` : undefined}>
        {glow && (
          <g opacity=".14" filter={`url(#${id}-glow)`}>
            <Pieces id={id} masks={artMasks} eraser={dynamic} rocket="data-glyph-rocket" fill={fillFor} />
          </g>
        )}
        <Pieces id={id} masks={artMasks} eraser={dynamic} rocket="data-glyph-rocket" fill={fillFor} />
      </g>
      {showBeam && (
        <g opacity=".62" style={{ mixBlendMode: blend }}>
          <Pieces id={id} masks="beam" eraser={false} rocket="data-glyph-rocket-beam" fill={beamFill} />
        </g>
      )}
      {dynamic && (
        <circle data-glyph-head="" r="46" fill={`url(#${id}-head)`} opacity="0" style={{ mixBlendMode: blend }} />
      )}
    </svg>
  )
}
