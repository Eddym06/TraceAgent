/**
 * Pure half of the brand-asset generator: the SVG files, the ICO container and
 * the lock that tells whether the committed rasters still match the artwork.
 * The artwork has one source, `packages/client/ui-primitives/src/brand/`; every
 * file here is derived from it. `gen-brand-assets.ts` is the command that writes
 * them and renders the PNG and ICO through a browser.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { tsImport } from 'tsx/esm/api'

const root = resolve(import.meta.dirname, '..')
const PRIMITIVES = resolve(root, 'packages/client/ui-primitives')
const BRAND_SRC = '../packages/client/ui-primitives/src'

/** Where each derived file lives, relative to the repository root. */
export const BRAND_OUTPUTS = {
  webFavicon: 'apps/web/public/favicon.svg',
  websiteFavicon: 'website/public/favicon.svg',
  websiteWordmark: 'website/public/wordmark.svg',
  desktopPng: 'apps/desktop/build/icon.png',
  desktopIco: 'apps/desktop/build/icon.ico',
  desktopIntroGlyph: 'apps/desktop/renderer/intro-glyph.js',
  desktopIntroFont: 'apps/desktop/renderer/geist-latin.woff2',
  lock: 'scripts/brand-assets.lock.json',
} as const

/** Edge of the PNG that electron-builder and the window icon use. */
export const ICON_PNG_SIZE = 1024

/** Sizes packed into the Windows icon, smallest first. */
export const ICON_ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const

/** The app-icon tile: a rounded square in the palette's surface colour with the glyph centred on it. */
export const TILE = { size: 64, radius: 14, glyphWidth: 46 } as const

/** Which glyph variant an icon of a given edge uses, and the width the variant is drawn at. */
export interface IconPlan {
  readonly variant: 'rich' | 'flat'
  /** Width the glyph is rendered at before it is scaled into the tile; it decides thickening and glow. */
  readonly drawnWidth: number
}

/**
 * Choose how to draw the icon at a given pixel edge. Large icons carry the shaded
 * artwork; small ones use the flat glyph, thickened for the pixels it will land on.
 * @param edge - icon edge in px.
 * @returns the plan.
 */
export function iconPlan(edge: number): IconPlan {
  if (edge >= 128) return { variant: 'rich', drawnWidth: 100 }
  if (edge > 48) return { variant: 'flat', drawnWidth: 56 }
  return { variant: 'flat', drawnWidth: Math.round(edge * TILE.glyphWidth / TILE.size) }
}

/** The brand modules, loaded from source so the generator never reads a stale build. */
export interface BrandKit {
  /** Server-render the glyph. */
  glyph(props: Readonly<Record<string, unknown>>): string
  /** Default palette's surface and colours. */
  palette: { readonly surface: string }
  /** Height-to-width ratio of the glyph's own frame. */
  aspect: number
  wordmark: {
    readonly height: number
    readonly mark: { readonly x: number; readonly width: number }
    readonly text: { readonly x: number; readonly width: number; readonly fontSize: number }
    readonly content: string
  }
}

/** React logs this on the server for `useLayoutEffect`; the glyph is only ever rendered once here. */
const SERVER_LAYOUT_EFFECT_WARNING = 'useLayoutEffect does nothing on the server'

/** Imports one module of the ui-primitives source by its path under `src/`. */
export type BrandModuleLoader = (file: string) => Promise<Record<string, unknown>>

/**
 * Default loader: compiles the source on the fly. The glyph is JSX that needs the
 * package's own compiler settings, so the command must run as
 * `tsx --tsconfig packages/client/ui-primitives/tsconfig.json scripts/gen-brand-assets.ts`
 * (the `gen-brand-assets` and `verify-brand-assets` scripts do). A test host that
 * already compiles the source passes its own loader instead.
 */
const tsxLoader: BrandModuleLoader = file => tsImport(`${BRAND_SRC}/${file}`, import.meta.url)

let kit: Promise<BrandKit> | undefined

/**
 * Load the brand modules.
 * @param load - how to import a module of the package source; the default loader's result is cached.
 * @returns the kit.
 */
export function loadBrandKit(load: BrandModuleLoader = tsxLoader): Promise<BrandKit> {
  if (load !== tsxLoader) return buildBrandKit(load)
  kit ??= buildBrandKit(load)
  return kit
}

async function buildBrandKit(load: BrandModuleLoader): Promise<BrandKit> {
  {
    const glyphModule = await load('brand/TraceGlyph.tsx')
    const geometry = await load('brand/glyph-geometry.ts')
    const palettes = await load('brand/glyph-palettes.ts') as {
      getGlyphPalette(name?: string): { surface: string }
      DEFAULT_GLYPH_PALETTE: string
    }
    const wordmarkModule = await load('BrandWordmark.tsx') as {
      BRAND_WORDMARK_LAYOUT: BrandKit['wordmark']
      BRAND_WORDMARK_TEXT: string
    }
    const primitivesRequire = createRequire(resolve(PRIMITIVES, 'package.json'))
    const react = primitivesRequire('react') as { createElement(type: unknown, props: unknown): unknown }
    const server = primitivesRequire('react-dom/server') as { renderToStaticMarkup(element: unknown): string }
    const palette = palettes.getGlyphPalette(palettes.DEFAULT_GLYPH_PALETTE)
    return {
      glyph(props) {
        const error = console.error
        console.error = (...args: unknown[]) => {
          if (typeof args[0] === 'string' && args[0].includes(SERVER_LAYOUT_EFFECT_WARNING)) return
          error(...args)
        }
        try {
          return server.renderToStaticMarkup(react.createElement(glyphModule.TraceGlyph, props))
        } finally {
          console.error = error
        }
      },
      palette,
      aspect: (geometry.GLYPH_VIEWBOX as { height: number; width: number }).height
        / (geometry.GLYPH_VIEWBOX as { height: number; width: number }).width,
      wordmark: { ...wordmarkModule.BRAND_WORDMARK_LAYOUT, content: wordmarkModule.BRAND_WORDMARK_TEXT },
    }
  }
}

/** Trim float noise so generated files are stable and short. */
const num = (value: number): string => String(Number(value.toFixed(4)))

/**
 * The app-icon tile as a standalone SVG.
 * @param brand - the loaded brand kit.
 * @param plan - variant and drawn width.
 * @param edge - pixel size written into `width` and `height` (the viewBox stays 64).
 * @returns the SVG text.
 */
export function tileSvg(brand: BrandKit, plan: IconPlan, edge: number = TILE.size): string {
  const inner = brand.glyph({
    size: plan.drawnWidth,
    mode: 'static',
    tone: 'dark',
    variant: plan.variant,
  })
  const scale = TILE.glyphWidth / plan.drawnWidth
  const x = (TILE.size - TILE.glyphWidth) / 2
  const y = (TILE.size - plan.drawnWidth * brand.aspect * scale) / 2
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${edge}" height="${edge}" viewBox="0 0 ${TILE.size} ${TILE.size}" fill="none">`,
    `<rect width="${TILE.size}" height="${TILE.size}" rx="${TILE.radius}" fill="${brand.palette.surface}"/>`,
    `<g transform="translate(${num(x)} ${num(y)}) scale(${num(scale)})">${inner}</g>`,
    '</svg>',
    '',
  ].join('\n')
}

/**
 * The wordmark as a standalone SVG: the glyph on a light surface and the name in dark ink.
 * @param brand - the loaded brand kit.
 * @returns the SVG text.
 */
export function wordmarkSvg(brand: BrandKit): string {
  const { height, mark, text, content } = brand.wordmark
  const width = text.x + text.width
  const glyph = brand.glyph({ size: mark.width, mode: 'static', tone: 'light', variant: 'flat' })
  const y = (height - mark.width * brand.aspect) / 2
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none">`,
    `<g transform="translate(${mark.x} ${num(y)})">${glyph}</g>`,
    `<text x="${text.x}" y="${height / 2}" dominant-baseline="central" fill="#0c0d0f" font-size="${text.fontSize}" font-weight="600" textLength="${text.width}" lengthAdjust="spacingAndGlyphs" font-family="Inter Variable, Inter, system-ui, sans-serif" letter-spacing="-0.01em">${content}</text>`,
    '</svg>',
    '',
  ].join('\n')
}

/**
 * Every SVG the generator owns.
 * @param brand - the loaded brand kit.
 * @returns file text keyed by repository-relative path.
 */
export function svgAssets(brand: BrandKit): Record<string, string> {
  const favicon = tileSvg(brand, { variant: 'flat', drawnWidth: 22 })
  return {
    [BRAND_OUTPUTS.webFavicon]: favicon,
    [BRAND_OUTPUTS.websiteFavicon]: favicon,
    [BRAND_OUTPUTS.websiteWordmark]: wordmarkSvg(brand),
  }
}

/**
 * Hash that changes whenever anything the rasters are rendered from does: the
 * artwork, the palette, the glyph's render code or the tile layout. It hashes the
 * SVG each icon plan produces rather than the data, so it cannot miss a change in
 * how the glyph is drawn, and it does not depend on how the modules were loaded.
 * @param brand - the loaded brand kit.
 * @returns a hex SHA-256.
 */
export function sourceHash(brand: BrandKit): string {
  const plans = [16, 32, 64, 128, ICON_PNG_SIZE].map(edge => tileSvg(brand, iconPlan(edge), edge))
  return sha256(JSON.stringify({ plans, tile: TILE }))
}

/**
 * SHA-256 of a string or bytes.
 * @param data - content to hash.
 * @returns a hex digest.
 */
export function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Width in px the Desktop launch intro draws the glyph at. */
const INTRO_GLYPH_WIDTH = 196

/** Modules of the animated glyph that need neither React nor a build. */
const INTRO_ENTRY = [
  "export { createGlyphDriver } from './glyph-driver.ts'",
  "export { getGlyphLayout } from './glyph-layout.ts'",
  "export { glyphFrame, LOGO_SECONDS } from './glyph-model.ts'",
].join('\n')

/** The part of esbuild used here; the package belongs to the Desktop workspace, which also ships the output. */
interface Bundler {
  buildSync(options: Readonly<Record<string, unknown>>): { readonly outputFiles: readonly { readonly text: string }[] }
}

/**
 * Files of the Desktop launch intro, which plays before the Host can serve the client:
 * the glyph's rendered markup for each surface with the code that animates it, and the
 * latin subset of the interface face.
 * @param brand - the loaded brand kit.
 * @returns file bytes keyed by repository-relative path.
 */
export function introAssets(brand: BrandKit): Record<string, Buffer> {
  const bundler = createRequire(resolve(root, 'apps/desktop/package.json'))('esbuild') as Bundler
  const [animation] = bundler.buildSync({
    stdin: { contents: INTRO_ENTRY, resolveDir: resolve(PRIMITIVES, 'src/brand'), loader: 'ts' },
    bundle: true, format: 'esm', target: 'es2024', minify: true, legalComments: 'none', write: false,
  }).outputFiles
  if (animation === undefined) throw new Error('brand assets: the intro animation produced no output')
  const markup = Object.fromEntries((['dark', 'light'] as const).map(tone => [tone, brand.glyph({
    size: INTRO_GLYPH_WIDTH, mode: 'logo', then: 'beam', tone, variant: 'rich',
  })]))
  const font = createRequire(resolve(root, 'apps/web/package.json'))
    .resolve('@fontsource-variable/geist/files/geist-latin-wght-normal.woff2')
  return {
    [BRAND_OUTPUTS.desktopIntroGlyph]: Buffer.from([
      '// Generated by scripts/gen-brand-assets.ts from packages/client/ui-primitives/src/brand. Do not edit.',
      `export const glyphMarkup = ${JSON.stringify(markup)}`,
      animation.text,
    ].join('\n')),
    [BRAND_OUTPUTS.desktopIntroFont]: readFileSync(font),
  }
}

/** What the lock records about the last generation. */
export interface BrandLock {
  /** Hash of the artwork the rasters were rendered from. */
  readonly sourceHash: string
  /** Hash of each SVG written. */
  readonly svg: Readonly<Record<string, string>>
}

/**
 * Pack PNG images into an ICO container (PNG payloads, supported since Windows Vista).
 * @param images - one entry per size.
 * @returns the ICO file bytes.
 */
export function packIco(images: readonly { readonly size: number; readonly png: Uint8Array }[]): Buffer {
  const header = Buffer.alloc(6 + images.length * 16)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size, png }, i) => {
    const entry = 6 + i * 16
    header.writeUInt8(size >= 256 ? 0 : size, entry)
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1)
    header.writeUInt8(0, entry + 2)
    header.writeUInt8(0, entry + 3)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...images.map(({ png }) => png)])
}

/**
 * Read a PNG's pixel size from its header.
 * @param png - PNG bytes.
 * @returns width and height, or `undefined` when the bytes are not a PNG.
 */
export function pngSize(png: Uint8Array): { width: number; height: number } | undefined {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (png.length < 24 || signature.some((byte, i) => png[i] !== byte)) return undefined
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/**
 * Read the sizes an ICO declares.
 * @param ico - ICO bytes.
 * @returns the edge of every image, or `undefined` when the bytes are not an ICO.
 */
export function icoSizes(ico: Uint8Array): number[] | undefined {
  if (ico.length < 6) return undefined
  const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength)
  if (view.getUint16(0, true) !== 0 || view.getUint16(2, true) !== 1) return undefined
  const count = view.getUint16(4, true)
  if (ico.length < 6 + count * 16) return undefined
  return Array.from({ length: count }, (_, i) => view.getUint8(6 + i * 16) || 256)
}

/**
 * Compare the committed brand files with what the artwork produces.
 * @param brand - the loaded brand kit.
 * @param read - reads a repository-relative file, or `undefined` when it does not exist.
 * @returns one message per problem; empty when everything is current.
 */
export function checkBrandAssets(
  brand: BrandKit,
  read: (path: string) => Buffer | undefined = path => existsSync(resolve(root, path)) ? readFileSync(resolve(root, path)) : undefined,
): string[] {
  const problems: string[] = []
  const expected = svgAssets(brand)
  for (const [path, content] of Object.entries(expected)) {
    const found = read(path)
    if (found === undefined) problems.push(`${path} is missing`)
    else if (found.toString('utf8') !== content) problems.push(`${path} is stale`)
  }
  for (const [path, content] of Object.entries(introAssets(brand))) {
    const found = read(path)
    if (found === undefined) problems.push(`${path} is missing`)
    else if (!found.equals(content)) problems.push(`${path} is stale`)
  }
  const lockBytes = read(BRAND_OUTPUTS.lock)
  const lock = lockBytes === undefined ? undefined : JSON.parse(lockBytes.toString('utf8')) as BrandLock
  if (lock === undefined) {
    problems.push(`${BRAND_OUTPUTS.lock} is missing`)
  } else if (lock.sourceHash !== sourceHash(brand)) {
    problems.push(`${BRAND_OUTPUTS.desktopPng} and ${BRAND_OUTPUTS.desktopIco} were rendered from other artwork`)
  }
  const png = read(BRAND_OUTPUTS.desktopPng)
  const size = png === undefined ? undefined : pngSize(png)
  if (size?.width !== ICON_PNG_SIZE || size.height !== ICON_PNG_SIZE) problems.push(`${BRAND_OUTPUTS.desktopPng} is not a ${ICON_PNG_SIZE}px PNG`)
  const ico = read(BRAND_OUTPUTS.desktopIco)
  const sizes = ico === undefined ? undefined : icoSizes(ico)
  if (sizes === undefined || sizes.join() !== ICON_ICO_SIZES.join()) problems.push(`${BRAND_OUTPUTS.desktopIco} does not hold ${ICON_ICO_SIZES.join(', ')}`)
  return problems
}
