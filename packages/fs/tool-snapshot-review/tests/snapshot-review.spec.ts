import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import * as SnapshotReview from '../src/index.ts'
import { compareImages, expectedFor, isExpected, validateSnapshotReviewArgs } from '../src/index.ts'
import type { RawImage, SnapshotReviewArgs, SnapshotReviewValue } from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

type Color = readonly [number, number, number]
interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly color: Color
}

/** A raw RGBA image filled with `fill`, with boxes painted over it. */
function raw(width: number, height: number, fill: Color, boxes: readonly Box[] = []): RawImage {
  const data = new Uint8Array(width * height * 4)
  for (let index = 0; index < width * height; index++) data.set([...fill, 255], index * 4)
  for (const box of boxes) {
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let x = box.x; x < box.x + box.width; x++) data.set([...box.color, 255], (y * width + x) * 4)
    }
  }
  return { width, height, data }
}

async function png(image: RawImage): Promise<Buffer> {
  return await sharp(Buffer.from(image.data), { raw: { width: image.width, height: image.height, channels: 4 } }).png().toBuffer()
}

async function workspace(files: Record<string, RawImage | string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-snapshot-review-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), typeof content === 'string' ? content : await png(content))
  }
  return root
}

async function setup(root: string, config: SnapshotReview.Config = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(SnapshotReview, config)
  return ctx
}

let counter = 0
interface Result {
  isError: boolean | undefined
  text: string
  value: SnapshotReviewValue
}

async function review(ctx: Context, args: SnapshotReviewArgs = {}): Promise<Result> {
  const result = await ctx.tools.execute({
    callId: ToolCallId(`review-${String(++counter)}`), name: 'snapshot_review', arguments: args, signal: new AbortController().signal,
  })
  return {
    isError: result.isError,
    text: result.content.map(block => (block.type === 'text' ? block.text : '')).join(''),
    value: (result as unknown as { value: SnapshotReviewValue }).value,
  }
}

const WHITE: Color = [255, 255, 255]
const BLUE: Color = [0, 0, 255]
const RED: Color = [255, 0, 0]

const RESULTS = 'test-results/home-chromium'
const FILES: Record<string, RawImage | string> = {
  [`${RESULTS}/header-actual.png`]: raw(100, 50, WHITE, [{ x: 0, y: 0, width: 100, height: 10, color: BLUE }]),
  [`${RESULTS}/header-expected.png`]: raw(100, 50, WHITE),
  [`${RESULTS}/header-diff.png`]: raw(100, 50, RED),
  [`${RESULTS}/footer-actual.png`]: raw(100, 50, WHITE, [{ x: 10, y: 40, width: 20, height: 2, color: RED }]),
  [`${RESULTS}/footer-expected.png`]: raw(100, 50, WHITE),
  [`${RESULTS}/speck-actual.png`]: raw(100, 50, WHITE, [{ x: 5, y: 5, width: 1, height: 3, color: [200, 200, 200] }]),
  [`${RESULTS}/speck-expected.png`]: raw(100, 50, WHITE),
  [`${RESULTS}/same-actual.png`]: raw(10, 10, WHITE, [{ x: 0, y: 0, width: 1, height: 1, color: [250, 250, 250] }]),
  [`${RESULTS}/same-expected.png`]: raw(10, 10, WHITE),
  [`${RESULTS}/size-actual.png`]: raw(12, 10, WHITE),
  [`${RESULTS}/size-expected.png`]: raw(10, 10, WHITE),
  [`${RESULTS}/broken-actual.png`]: 'not an image',
  [`${RESULTS}/broken-expected.png`]: 'not an image',
  [`${RESULTS}/lonely-actual.png`]: raw(2, 2, WHITE),
  [`${RESULTS}/notes.txt`]: 'x',
  'node_modules/pkg/skip-actual.png': raw(2, 2, WHITE),
  'node_modules/pkg/skip-expected.png': raw(2, 2, RED),
}

describe('helpers', () => {
  it('validates the arguments', () => {
    expect(() => { validateSnapshotReviewArgs({ paths: ['a'], expected: ['b'], pairs: [{ expected: 'a.png', actual: 'b.png' }] }) }).not.toThrow()
    expect(() => { validateSnapshotReviewArgs({ paths: [''] }) }).toThrow('paths must be')
    expect(() => { validateSnapshotReviewArgs({ expected: 'x' } as unknown as SnapshotReviewArgs) }).toThrow('expected must be')
    expect(() => { validateSnapshotReviewArgs({ pairs: 'x' } as unknown as SnapshotReviewArgs) }).toThrow('pairs must be')
    expect(() => { validateSnapshotReviewArgs({ pairs: [null] } as unknown as SnapshotReviewArgs) }).toThrow('pairs must be')
    expect(() => { validateSnapshotReviewArgs({ pairs: [{ expected: '', actual: 'b' }] }) }).toThrow('pairs must be')
    expect(() => { validateSnapshotReviewArgs({ pairs: [{ expected: 'a', actual: 3 }] } as unknown as SnapshotReviewArgs) }).toThrow('pairs must be')
  })

  it('finds the expected image beside an actual one, and matches names', () => {
    expect(expectedFor('a/b-actual.png', new Set(['b-expected.png']))).toBe('a/b-expected.png')
    expect(expectedFor('b_received.jpg', new Set(['b_reference.jpg', 'b-baseline.jpg']))).toBe('b_reference.jpg')
    expect(expectedFor('a/b.actual.webp', new Set(['b.baseline.webp']))).toBe('a/b.baseline.webp')
    expect(expectedFor('a/b-actual.png', new Set(['b-expected.jpg']))).toBeUndefined()
    expect(expectedFor('a/b.png', new Set(['b-expected.png']))).toBeUndefined()
    expect(isExpected('results/Header-chromium', ['header'])).toBe(true)
    expect(isExpected('results/footer', ['header'])).toBe(false)
  })

  it('groups changed pixels into regions, corners included, with their mean colors', () => {
    const before = raw(40, 20, WHITE)
    const after = raw(40, 20, WHITE, [
      { x: 0, y: 0, width: 4, height: 4, color: BLUE },
      { x: 8, y: 8, width: 2, height: 2, color: BLUE },
      { x: 30, y: 0, width: 2, height: 1, color: RED },
      { x: 30, y: 17, width: 2, height: 1, color: RED },
    ])
    const comparison = compareImages(before, after, { threshold: 16, mergeDistance: 8 })
    expect(comparison.compared).toBe(800)
    expect(comparison.changed).toBe(24)
    expect(comparison.regions).toEqual([
      { x: 0, y: 0, width: 10, height: 10, pixels: 20, before: '#ffffff', after: '#0000ff' },
      { x: 30, y: 0, width: 2, height: 1, pixels: 2, before: '#ffffff', after: '#ff0000' },
      { x: 30, y: 17, width: 2, height: 1, pixels: 2, before: '#ffffff', after: '#ff0000' },
    ])
    const edge = compareImages(raw(16, 16, WHITE), raw(16, 16, WHITE, [{ x: 7, y: 8, width: 2, height: 1, color: BLUE }]), {
      threshold: 0, mergeDistance: 0,
    })
    expect(edge.regions).toEqual([{ x: 7, y: 8, width: 2, height: 1, pixels: 2, before: '#ffffff', after: '#0000ff' }])
    const diagonal = compareImages(raw(16, 16, WHITE), raw(16, 16, WHITE, [
      { x: 8, y: 0, width: 1, height: 1, color: BLUE }, { x: 7, y: 8, width: 1, height: 1, color: BLUE },
    ]), { threshold: 0, mergeDistance: 8 })
    expect(diagonal.regions).toHaveLength(1)
    const row = compareImages(raw(16, 4, WHITE), raw(16, 4, WHITE, [
      { x: 0, y: 0, width: 1, height: 1, color: BLUE }, { x: 15, y: 0, width: 1, height: 1, color: RED },
    ]), { threshold: 0, mergeDistance: 2 })
    expect(row.regions.map(region => region.x)).toEqual([0, 15])
  })
})

describe('snapshot_review', () => {
  it('adds its prompt section and splits the snapshots into expected, odd, noise, and unchanged', async () => {
    const root = await workspace(FILES)
    const ctx = await setup(root)
    const section = (await ctx.systemPrompt.assemble()).sections.find(entry => entry.name === 'tool:snapshot_review')?.text
    expect(section).toContain('## snapshot_review')
    const result = await review(ctx, { expected: ['HEADER', 'login'] })
    expect(result.value).toMatchObject({ status: 'ok', compared: 5, changed: 3, odd: 2 })
    expect(result.text).toBe([
      'snapshot_review: 5 snapshots compared; 1 as expected, 2 odd, 1 noise only, 1 unchanged.',
      '',
      'Changed as expected:',
      `- ${RESULTS}/header: 20.0% of pixels changed in 1 region: 100×10 at (0, 0), #ffffff → #0000ff. Files: ${RESULTS}/header-diff.png (expected ${RESULTS}/header-expected.png).`,
      '',
      'Odd changes, not in expected; look at each before you accept it:',
      `- ${RESULTS}/footer: 0.8% of pixels changed in 1 region: 20×2 at (10, 40), #ffffff → #ff0000. Files: ${RESULTS}/footer-actual.png (expected ${RESULTS}/footer-expected.png).`,
      `- ${RESULTS}/size: size 10×10 → 12×10; no pixel of the shared area changed. Files: ${RESULTS}/size-actual.png (expected ${RESULTS}/size-expected.png).`,
      '',
      'Noise only (regions of at most 12 pixels, usually font smoothing or anti-aliasing):',
      `- ${RESULTS}/speck`,
      '',
      `No pixel changed: ${RESULTS}/same.`,
      '',
      'Expected to change, but no snapshot with that name did: login.',
      '',
      'Could not compare:',
      `- ${RESULTS}/broken: Input buffer contains unsupported image format`,
    ].join('\n'))
  })

  it('lists every real change when nothing is expected, and keeps within its limits', async () => {
    const root = await workspace(FILES)
    const plain = await review(await setup(root, { maxRegions: 1, noisePixels: 1 }), { paths: [RESULTS] })
    expect(plain.text).toContain('4 with real changes, 0 noise only')
    expect(plain.text).toContain('\nChanged:\n')
    expect(plain.text).toContain('0.06% of pixels changed in 1 region')

    const many = await workspace({
      'a-actual.png': raw(40, 20, WHITE, [{ x: 0, y: 0, width: 2, height: 2, color: RED }, { x: 30, y: 15, width: 2, height: 2, color: RED }]),
      'a-expected.png': raw(40, 20, WHITE),
      'b-actual.png': raw(2, 2, WHITE),
      'b-expected.png': raw(2, 2, WHITE),
    })
    const limited = await review(await setup(many, { maxRegions: 1, noisePixels: 0, maxSnapshots: 1 }))
    expect(limited.text).toContain('1 snapshot compared; 1 with real changes, 0 noise only.')
    expect(limited.text).toContain('Compared the first 1 of 2; pass paths to narrow the search.')
    expect(limited.text).toContain('1.0% of pixels changed in 2 regions: 2×2 at (0, 0), #ffffff → #ff0000; and 1 more.')

    const partial = await review(await setup(many, { maxFiles: 2 }))
    expect(partial.text).toContain('2 snapshots compared')
    expect(partial.text).toContain('Stopped searching after 2 files; pass paths to search the right folder.')
    const stopped = await review(await setup(root, { maxFiles: 1 }))
    expect(stopped.text).toContain('Stopped searching after 1 files')
    expect(stopped.value.status).toBe('none-found')
  })

  it('takes pairs and single images, and says when it finds nothing', async () => {
    const root = await workspace({
      'shots/one.png': raw(4, 4, WHITE),
      'shots/two.png': raw(4, 4, BLUE),
      'shots/x-actual.png': raw(4, 4, WHITE),
      'shots/x-expected.png': raw(4, 4, WHITE),
      'shots/y-actual.png': raw(4, 4, WHITE),
    })
    const ctx = await setup(root)
    const paired = await review(ctx, { pairs: [{ expected: 'shots/one.png', actual: 'shots/two.png' }] })
    expect(paired.text).toContain('- shots/two: 100.0% of pixels changed in 1 region: 4×4 at (0, 0), #ffffff → #0000ff. Files: shots/two.png (expected shots/one.png).')
    const both = await review(ctx, { pairs: [{ expected: 'shots/one.png', actual: 'shots/two.png' }], paths: ['./shots/x-actual.png', 'shots\\'] })
    expect(both.value.compared).toBe(3)
    const single = await review(ctx, { paths: ['shots/y-actual.png'] })
    expect(single.value.status).toBe('none-found')
    expect(single.text).toBe('snapshot_review: no image with an -actual or -received name and an -expected, -reference, or -baseline image beside it '
      + 'in shots/y-actual.png. Run the snapshot tests first, or pass pairs.')
    const top = await setup(await workspace({ 'z-actual.png': raw(2, 2, WHITE), 'z-expected.png': raw(2, 2, WHITE) }))
    expect((await review(top, { paths: ['z-actual.png'] })).value.compared).toBe(1)
    expect((await review(ctx, { paths: ['missing'] })).value.status).toBe('none-found')
    const empty = await review(await setup(await workspace({})))
    expect(empty.text).toContain('beside it in the workspace.')
  })

  it('describes its call', async () => {
    const ctx = await setup(await workspace({}))
    const tool = ctx.tools.get('snapshot_review')
    expect(tool?.presentCall?.({})).toEqual({ card: 'generic', title: 'snapshot_review: the workspace', kind: 'read' })
    expect(tool?.presentCall?.({ paths: ['a', 'b'] })).toMatchObject({ title: 'snapshot_review: a, b' })
    expect(tool?.presentCall?.({ pairs: [{ expected: 'a', actual: 'b' }] })).toMatchObject({ title: 'snapshot_review: 1 pair' })
    expect(tool?.presentCall?.({ pairs: [{ expected: 'a', actual: 'b' }, { expected: 'c', actual: 'd' }] })).toMatchObject({ title: 'snapshot_review: 2 pairs' })
  })
})
