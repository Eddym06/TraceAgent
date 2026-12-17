/**
 * Model-facing `snapshot_review`: the visual snapshots a test run left behind (an actual image
 * beside its expected one), compared pixel by pixel, with the changed regions of each, split into
 * the changes the agent meant to make, odd ones, and specks of rendering noise.
 * @module @eddym06/traceagent-tool-snapshot-review
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { FileSystem } from '@eddym06/traceagent-fs'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-system-prompt'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { sessionWorkspacePath } from '@eddym06/traceagent-workspace-branch-view'
import sharp from 'sharp'
import { compareImages } from './compare.ts'
import type { Comparison, RawImage, Region } from './compare.ts'

export { compareImages } from './compare.ts'
export type { Comparison, CompareOptions, RawImage, Region } from './compare.ts'

export const name = 'tool-snapshot-review'
export const inject = ['tools', 'systemPrompt', 'fs']

/** Configuration for `snapshot_review`. */
export interface Config {
  /** A pixel changed when one of its channels moved by more than this, out of 255. */
  threshold?: number
  /** Changed pixels closer than this, in pixels, belong to one region. */
  mergeDistance?: number
  /** A region with at most this many changed pixels is a speck of rendering noise. */
  noisePixels?: number
  /** Most regions shown for each snapshot. */
  maxRegions?: number
  /** Most snapshots compared in one call. */
  maxSnapshots?: number
  /** Most files looked at while searching for snapshots. */
  maxFiles?: number
  /** Images larger than this, in bytes, are not read. */
  maxImageBytes?: number
  /** Images with more pixels than this are not decoded. */
  maxPixels?: number
  /** Folder names never searched. */
  skipFolders?: string[]
}

export const Config: z<Config> = z.object({
  threshold: z.natural().max(254).default(16),
  mergeDistance: z.natural().min(1).default(8),
  noisePixels: z.natural().default(12),
  maxRegions: z.natural().min(1).default(4),
  maxSnapshots: z.natural().min(1).default(40),
  maxFiles: z.natural().min(1).default(50_000),
  maxImageBytes: z.natural().min(1).default(32 * 1024 * 1024),
  maxPixels: z.natural().min(1).default(40_000_000),
  skipFolders: z.array(z.string()).default(['node_modules', '.git', '.venv', 'venv', '__pycache__']),
})

type Settings = Required<Config>

/** An actual image and the expected one it is checked against. */
export interface SnapshotPair {
  readonly expected: string
  readonly actual: string
}

/** The arguments the model passes. */
export interface SnapshotReviewArgs {
  readonly paths?: readonly string[]
  readonly pairs?: readonly SnapshotPair[]
  readonly expected?: readonly string[]
}

/** The result value. */
export interface SnapshotReviewValue {
  status: 'ok' | 'none-found'
  compared: number
  changed: number
  odd: number
  text: string
}

/** The system prompt section that tells the model when to call `snapshot_review`. */
export const SECTION = `## snapshot_review\n${[
  'When visual snapshot tests fail (Playwright toHaveScreenshot, or any runner that writes an -actual image beside an -expected one),',
  'call snapshot_review before you update the snapshots. Pass in `expected` the names of the snapshots you meant to change;',
  'it compares each pair pixel by pixel and splits them into those changes, odd changes you did not mean to make, and specks of rendering noise,',
  'with where each changed region is and its colors before and after. Look at an odd one with read_image before you accept it.',
].join(' ')}`

const IMAGE = /\.(?:png|jpe?g|webp)$/i
const ACTUAL = /^(.*)[-_.](?:actual|received)(\.(?:png|jpe?g|webp))$/i
const EXPECTED_WORDS = ['expected', 'reference', 'baseline', 'snap']

/**
 * Check the arguments before anything is read.
 * @param args - the call arguments.
 */
export function validateSnapshotReviewArgs(args: SnapshotReviewArgs): void {
  const strings = (value: unknown): boolean => Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0)
  if (args.paths !== undefined && !strings(args.paths)) throw new Error('snapshot_review: paths must be a list of folders or files in the workspace')
  if (args.expected !== undefined && !strings(args.expected)) throw new Error('snapshot_review: expected must be a list of snapshot names, or parts of them')
  const isPair = (item: unknown): boolean => {
    const pair = item as Partial<Record<keyof SnapshotPair, unknown>> | null
    return typeof pair === 'object' && pair !== null && typeof pair.expected === 'string' && typeof pair.actual === 'string'
      && pair.expected !== '' && pair.actual !== ''
  }
  if (args.pairs !== undefined && (!Array.isArray(args.pairs) || !(args.pairs as unknown[]).every(isPair))) {
    throw new Error('snapshot_review: pairs must be a list of { expected, actual } image paths')
  }
}

/**
 * The expected image that goes with an actual one, among the files of its folder.
 * @param actual - the actual image's path.
 * @param siblings - the names of the files in its folder.
 * @returns the expected image's path, or undefined when there is none.
 */
export function expectedFor(actual: string, siblings: ReadonlySet<string>): string | undefined {
  const slash = actual.lastIndexOf('/')
  const folder = actual.slice(0, slash + 1)
  const match = ACTUAL.exec(actual.slice(slash + 1))
  if (match === null) return undefined
  const [, stem, extension] = match as unknown as [string, string, string]
  for (const word of EXPECTED_WORDS) {
    for (const separator of ['-', '_', '.']) {
      const name = `${stem}${separator}${word}${extension}`
      if (siblings.has(name)) return `${folder}${name}`
    }
  }
  return undefined
}

/**
 * Whether a snapshot is one the agent meant to change: its name contains one of the given names,
 * case ignored.
 * @param snapshot - the snapshot's name.
 * @param expected - the names the agent passed.
 * @returns true when it is expected.
 */
export function isExpected(snapshot: string, expected: readonly string[]): boolean {
  const lower = snapshot.toLowerCase()
  return expected.some(item => lower.includes(item.toLowerCase()))
}

/** The image pairs under a folder, each with its diff image when the runner wrote one. */
async function findPairs(
  fs: FileSystem, base: string, rel: string, settings: Settings, budget: { files: number }, signal: AbortSignal,
): Promise<Array<SnapshotPair & { diff?: string }>> {
  let entries
  try {
    entries = await fs.listDir(await fs.resolve(rel === '' ? '.' : rel, { cwd: base, signal }), signal)
  } catch {
    // A path that cannot be listed holds no snapshots.
    return []
  }
  budget.files -= entries.length
  const names = new Set(entries.filter(entry => entry.type === 'file').map(entry => entry.name))
  const pairs: Array<SnapshotPair & { diff?: string }> = []
  const prefix = rel === '' ? '' : `${rel}/`
  for (const entry of entries.sort((left, right) => Number(left.name > right.name) - Number(left.name < right.name))) {
    if (entry.type === 'directory') {
      if (budget.files > 0 && !settings.skipFolders.includes(entry.name)) pairs.push(...await findPairs(fs, base, `${prefix}${entry.name}`, settings, budget, signal))
      continue
    }
    const expected = IMAGE.test(entry.name) ? expectedFor(`${prefix}${entry.name}`, names) : undefined
    if (expected === undefined) continue
    const diff = entry.name.replace(ACTUAL, '$1-diff$2')
    pairs.push({ expected, actual: `${prefix}${entry.name}`, ...names.has(diff) ? { diff: `${prefix}${diff}` } : {} })
  }
  return pairs
}

/** One reviewed snapshot. */
interface Reviewed {
  readonly name: string
  readonly pair: SnapshotPair & { diff?: string }
  readonly expectedSize: string
  readonly actualSize: string
  readonly comparison: Comparison
}

async function decode(fs: FileSystem, base: string, path: string, settings: Settings, signal: AbortSignal): Promise<RawImage> {
  const target = await fs.resolve(path, { cwd: base, signal })
  const bytes = await fs.readBytes(target, signal, settings.maxImageBytes)
  const { data, info } = await sharp(bytes, { failOn: 'error', limitInputPixels: settings.maxPixels }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }
}

function percent(part: number, whole: number): string {
  const value = (part / Math.max(1, whole)) * 100
  return `${value < 0.1 ? value.toFixed(2) : value.toFixed(1)}%`
}

function describe(item: Reviewed, settings: Settings): string {
  const { comparison } = item
  const parts = [`- ${item.name}:`]
  if (item.expectedSize !== item.actualSize) parts.push(`size ${item.expectedSize} → ${item.actualSize};`)
  if (comparison.changed > 0) {
    const regions = comparison.regions.length
    parts.push(`${percent(comparison.changed, comparison.compared)} of pixels changed in ${String(regions)} region${regions === 1 ? '' : 's'}:`)
    const shown = comparison.regions.slice(0, settings.maxRegions).map((region: Region) =>
      `${region.width}×${region.height} at (${String(region.x)}, ${String(region.y)}), ${region.before} → ${region.after}`)
    parts.push(`${shown.join('; ')}${regions > shown.length ? `; and ${String(regions - shown.length)} more` : ''}.`)
  } else {
    parts.push('no pixel of the shared area changed.')
  }
  parts.push(`Files: ${item.pair.diff ?? item.pair.actual} (expected ${item.pair.expected}).`)
  return parts.join(' ')
}

async function runSnapshotReview(
  ctx: Context, exec: ToolExecution, args: SnapshotReviewArgs, settings: Settings,
): Promise<SnapshotReviewValue> {
  validateSnapshotReviewArgs(args)
  const where = await sessionWorkspacePath(ctx.get('workspaceBranchViews'), exec.agent?.session)
  const base = ctx.fs.processPath(await ctx.fs.resolve(where, { signal: exec.signal }))
  const budget = { files: settings.maxFiles }
  const pairs: Array<SnapshotPair & { diff?: string }> = [...args.pairs ?? []]
  if (args.pairs === undefined || args.paths !== undefined) {
    for (const path of args.paths ?? ['']) {
      const clean = path.replaceAll('\\', '/').replace(/^\.\/?|\/$/g, '')
      const slash = clean.lastIndexOf('/')
      if (IMAGE.test(clean)) {
        const siblings = await ctx.fs.listDir(await ctx.fs.resolve(slash === -1 ? '.' : clean.slice(0, slash), { cwd: base, signal: exec.signal }), exec.signal)
        const expected = expectedFor(clean, new Set(siblings.map(entry => entry.name)))
        if (expected !== undefined) pairs.push({ expected, actual: clean })
      } else {
        pairs.push(...await findPairs(ctx.fs, base, clean, settings, budget, exec.signal))
      }
    }
  }
  const stopped = budget.files <= 0 ? `Stopped searching after ${String(settings.maxFiles)} files; pass paths to search the right folder.` : undefined
  if (pairs.length === 0) {
    const scope = args.paths === undefined ? 'the workspace' : args.paths.join(', ')
    const text = `snapshot_review: no image with an -actual or -received name and an -expected, -reference, or -baseline image beside it in ${scope}. `
      + 'Run the snapshot tests first, or pass pairs.'
    return { status: 'none-found', compared: 0, changed: 0, odd: 0, text: stopped === undefined ? text : `${text}\n${stopped}` }
  }

  const expectedNames = args.expected ?? []
  const reviewed: Reviewed[] = []
  const unreadable: string[] = []
  for (const pair of pairs.slice(0, settings.maxSnapshots)) {
    const name = pair.actual.replace(ACTUAL, '$1').replace(IMAGE, '')
    try {
      const before = await decode(ctx.fs, base, pair.expected, settings, exec.signal)
      const after = await decode(ctx.fs, base, pair.actual, settings, exec.signal)
      reviewed.push({
        name, pair,
        expectedSize: `${String(before.width)}×${String(before.height)}`,
        actualSize: `${String(after.width)}×${String(after.height)}`,
        comparison: compareImages(before, after, settings),
      })
    } catch (error) {
      unreadable.push(`- ${name}: ${(error as Error).message.split('\n')[0] as string}`)
    }
  }

  const real = (item: Reviewed): boolean =>
    item.expectedSize !== item.actualSize || item.comparison.regions.some(region => region.pixels > settings.noisePixels)
  const changed = reviewed.filter(item => item.comparison.changed > 0 || item.expectedSize !== item.actualSize)
  const meant = changed.filter(item => real(item) && isExpected(item.name, expectedNames))
  const odd = changed.filter(item => real(item) && !isExpected(item.name, expectedNames))
  const noise = changed.filter(item => !real(item))
  const unchanged = reviewed.filter(item => !changed.includes(item))
  const missing = expectedNames.filter(item => !meant.some(entry => isExpected(entry.name, [item])))

  const counts = [
    expectedNames.length > 0 ? `${String(meant.length)} as expected` : false,
    `${String(odd.length)} ${expectedNames.length > 0 ? 'odd' : 'with real changes'}`,
    `${String(noise.length)} noise only`,
    unchanged.length > 0 ? `${String(unchanged.length)} unchanged` : false,
  ].filter(item => item !== false)
  const lines = [`snapshot_review: ${String(reviewed.length)} snapshot${reviewed.length === 1 ? '' : 's'} compared; ${counts.join(', ')}.`]
  if (pairs.length > reviewed.length + unreadable.length) lines.push(`Compared the first ${String(settings.maxSnapshots)} of ${String(pairs.length)}; pass paths to narrow the search.`)
  if (stopped !== undefined) lines.push(stopped)
  if (meant.length > 0) lines.push('', 'Changed as expected:', ...meant.map(item => describe(item, settings)))
  if (odd.length > 0) {
    lines.push('', expectedNames.length > 0 ? 'Odd changes, not in expected; look at each before you accept it:' : 'Changed:', ...odd.map(item => describe(item, settings)))
  }
  if (noise.length > 0) {
    lines.push('', `Noise only (regions of at most ${String(settings.noisePixels)} pixels, usually font smoothing or anti-aliasing):`, ...noise.map(item => `- ${item.name}`))
  }
  if (unchanged.length > 0) lines.push('', `No pixel changed: ${unchanged.map(item => item.name).join(', ')}.`)
  if (missing.length > 0) lines.push('', `Expected to change, but no snapshot with that name did: ${missing.join(', ')}.`)
  if (unreadable.length > 0) lines.push('', 'Could not compare:', ...unreadable)
  return { status: 'ok', compared: reviewed.length, changed: meant.length + odd.length, odd: odd.length, text: lines.join('\n') }
}

/**
 * Register the `snapshot_review` tool and its guidance.
 * @param ctx - plugin context.
 * @param config - validated configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Settings

  ctx.systemPrompt.section({
    name: 'tool:snapshot_review',
    order: ctx.systemPrompt.getSectionOrder('TOOL_SNAPSHOT_REVIEW'),
    text: SECTION,
  })

  ctx.tools.register(defineTool({
    name: 'snapshot_review',
    description: 'Compare the failed visual snapshots a test run left behind (-actual beside -expected images) pixel by pixel, '
      + 'and split them into the changes you meant to make, odd ones, and rendering noise, with each changed region.',
    parameters: {
      paths: { type: 'array', items: { type: 'string' }, description: 'Folders to search, such as test-results, or -actual images; default the whole workspace.' },
      pairs: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: { expected: { type: 'string', required: true }, actual: { type: 'string', required: true } },
        },
        description: 'Image pairs to compare directly, when the names do not follow the -actual and -expected pattern.',
      },
      expected: { type: 'array', items: { type: 'string' }, description: 'Names, or parts of names, of the snapshots you meant to change.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          compared: { type: 'integer', required: true },
          changed: { type: 'integer', required: true },
          odd: { type: 'integer', required: true },
          status: { type: 'string', required: true, enum: ['ok', 'none-found'] },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    presentCall: (args: unknown) => {
      const { paths, pairs } = args as SnapshotReviewArgs
      const scope = pairs !== undefined ? `${String(pairs.length)} pair${pairs.length === 1 ? '' : 's'}` : paths?.join(', ') ?? 'the workspace'
      return { card: 'generic', title: `snapshot_review: ${scope}`, kind: 'read' }
    },
    async execute(args: SnapshotReviewArgs, exec) {
      return await runSnapshotReview(ctx, exec, args, settings)
    },
  }))
}
