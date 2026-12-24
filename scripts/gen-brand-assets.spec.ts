// @vitest-environment node
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BRAND_OUTPUTS, checkBrandAssets, ICON_ICO_SIZES, ICON_PNG_SIZE, iconPlan, icoSizes, introAssets, loadBrandKit,
  packIco,
  pngSize, sha256, sourceHash, svgAssets, tileSvg, wordmarkSvg, type BrandKit,
} from './brand-assets.ts'

/**
 * The package source, compiled by vitest itself, so the spec does not depend on the
 * command's tsx flags. The path is computed on purpose: the host project that
 * type-checks this file does not compile the client's JSX, and a literal import
 * would pull that source into it.
 */
const PRIMITIVES_SRC = resolve(import.meta.dirname, '../packages/client/ui-primitives/src')
async function kit(): Promise<BrandKit> {
  return loadBrandKit(file => import(/* @vite-ignore */ join(PRIMITIVES_SRC, file)))
}

/** A minimal valid PNG header of the given size (enough for the size reader). */
function fakePng(width: number, height: number): Buffer {
  const png = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png)
  png.writeUInt32BE(13, 8)
  png.write('IHDR', 12, 'ascii')
  png.writeUInt32BE(width, 16)
  png.writeUInt32BE(height, 20)
  return png
}

describe('brand SVG assets', () => {
  it('are deterministic', async () => {
    const brand = await kit()
    expect(svgAssets(brand)).toEqual(svgAssets(brand))
  })

  it('draw the TraceAgent glyph and carry no other product name', async () => {
    const brand = await kit()
    for (const [path, content] of Object.entries(svgAssets(brand))) {
      expect(content.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), path).toBe(true)
      expect(content.endsWith('</svg>\n'), path).toBe(true)
      expect(content.toLowerCase(), path).not.toMatch(/deepseek|whale|harness/)
    }
    expect(wordmarkSvg(brand)).toContain('>TraceAgent</text>')
    expect(tileSvg(brand, iconPlan(64))).toContain(`fill="${brand.palette.surface}"`)
  })

  it('keep the favicon small and free of animation masks', async () => {
    const brand = await kit()
    const favicon = svgAssets(brand)[BRAND_OUTPUTS.webFavicon]!
    expect(favicon.length).toBeLessThan(16_000)
    expect(favicon).not.toContain('data-glyph-reveal')
    expect(favicon).not.toContain('<image')
    expect(svgAssets(brand)[BRAND_OUTPUTS.websiteFavicon]).toBe(favicon)
  })

  it('size the tile for the pixels it will land on', () => {
    expect(iconPlan(16)).toEqual({ variant: 'flat', drawnWidth: 12 })
    expect(iconPlan(48).variant).toBe('flat')
    expect(iconPlan(64)).toEqual({ variant: 'flat', drawnWidth: 56 })
    expect(iconPlan(128)).toEqual({ variant: 'rich', drawnWidth: 100 })
    expect(iconPlan(ICON_PNG_SIZE).variant).toBe('rich')
  })

  it('embed the shaded artwork only in the rich icons', async () => {
    const brand = await kit()
    expect(tileSvg(brand, iconPlan(256), 256)).toContain('<image')
    expect(tileSvg(brand, iconPlan(32), 32)).not.toContain('<image')
    expect(tileSvg(brand, iconPlan(32), 32)).toContain('width="32" height="32" viewBox="0 0 64 64"')
  })
})

describe('ICO and PNG helpers', () => {
  it('pack PNG payloads behind a directory that points at each of them', () => {
    const one = fakePng(16, 16)
    const two = fakePng(256, 256)
    const ico = packIco([{ size: 16, png: one }, { size: 256, png: two }])
    expect(icoSizes(ico)).toEqual([16, 256])
    expect(ico.readUInt32LE(6 + 12)).toBe(6 + 2 * 16)
    expect(ico.readUInt32LE(6 + 16 + 12)).toBe(6 + 2 * 16 + one.length)
    expect(ico.subarray(ico.readUInt32LE(6 + 12), ico.readUInt32LE(6 + 12) + one.length)).toEqual(one)
    expect(ico.readUInt8(6 + 16)).toBe(0)
  })

  it('read a PNG size and reject anything else', () => {
    expect(pngSize(fakePng(1024, 512))).toEqual({ width: 1024, height: 512 })
    expect(pngSize(Buffer.from('not a png at all, just text........'))).toBeUndefined()
    expect(pngSize(Buffer.alloc(4))).toBeUndefined()
  })

  it('reject bytes that are not an ICO', () => {
    expect(icoSizes(Buffer.alloc(2))).toBeUndefined()
    expect(icoSizes(Buffer.from([1, 0, 1, 0, 1, 0]))).toBeUndefined()
    expect(icoSizes(Buffer.from([0, 0, 1, 0, 3, 0]))).toBeUndefined()
  })

  it('hash text and bytes alike', () => {
    expect(sha256('a')).toBe(sha256(Buffer.from('a')))
    expect(sha256('a')).not.toBe(sha256('b'))
  })
})

describe('brand asset check', () => {
  it('finds the committed files current', async () => {
    expect(checkBrandAssets(await kit())).toEqual([])
  })

  it('names every file that is missing', async () => {
    const problems = checkBrandAssets(await kit(), () => undefined)
    expect(problems.join('\n')).toContain(`${BRAND_OUTPUTS.webFavicon} is missing`)
    expect(problems.join('\n')).toContain(`${BRAND_OUTPUTS.desktopIntroFont} is missing`)
    expect(problems.join('\n')).toContain(`${BRAND_OUTPUTS.lock} is missing`)
    expect(problems.join('\n')).toContain(`${BRAND_OUTPUTS.desktopPng} is not a ${ICON_PNG_SIZE}px PNG`)
    expect(problems.join('\n')).toContain(`${BRAND_OUTPUTS.desktopIco} does not hold`)
  })

  it('reports a stale SVG and rasters rendered from other artwork', async () => {
    const brand = await kit()
    const svgs = svgAssets(brand)
    const files = new Map<string, Buffer>([...Object.entries(introAssets(brand)),
      ...Object.entries(svgs).map(([path, text]) => [path, Buffer.from(text)] as const)])
    files.set(BRAND_OUTPUTS.webFavicon, Buffer.from('<svg/>'))
    files.set(BRAND_OUTPUTS.desktopIntroGlyph, Buffer.from('export const glyphMarkup = {}'))
    files.set(BRAND_OUTPUTS.lock, Buffer.from(JSON.stringify({ sourceHash: 'old', svg: {} })))
    files.set(BRAND_OUTPUTS.desktopPng, fakePng(ICON_PNG_SIZE, ICON_PNG_SIZE))
    files.set(BRAND_OUTPUTS.desktopIco, packIco(ICON_ICO_SIZES.map(size => ({ size, png: fakePng(size, size) }))))
    const problems = checkBrandAssets(brand, path => files.get(path))
    expect(problems).toEqual([
      `${BRAND_OUTPUTS.webFavicon} is stale`,
      `${BRAND_OUTPUTS.desktopIntroGlyph} is stale`,
      `${BRAND_OUTPUTS.desktopPng} and ${BRAND_OUTPUTS.desktopIco} were rendered from other artwork`,
    ])
  })

  it('accepts rasters whose lock matches the artwork', async () => {
    const brand = await kit()
    const files = new Map<string, Buffer>([...Object.entries(introAssets(brand)),
      ...Object.entries(svgAssets(brand)).map(([path, text]) => [path, Buffer.from(text)] as const)])
    files.set(BRAND_OUTPUTS.lock, Buffer.from(JSON.stringify({ sourceHash: sourceHash(brand), svg: {} })))
    files.set(BRAND_OUTPUTS.desktopPng, fakePng(ICON_PNG_SIZE, ICON_PNG_SIZE))
    files.set(BRAND_OUTPUTS.desktopIco, packIco(ICON_ICO_SIZES.map(size => ({ size, png: fakePng(size, size) }))))
    expect(checkBrandAssets(brand, path => files.get(path))).toEqual([])
  })

  it('changes its source hash with the artwork', async () => {
    const brand = await kit()
    const other: BrandKit = { ...brand, glyph: () => '<svg/>' }
    expect(sourceHash(other)).not.toBe(sourceHash(brand))
  })
})
