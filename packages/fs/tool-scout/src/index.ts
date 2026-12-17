/**
 * Model-facing `scout`: a compact map of the workspace (languages, manifests and their scripts,
 * packages, entry points, docs, CI, and the folder tree with file counts) in one call, kept for
 * the rest of the session so the agent orients itself once instead of with many glob and read calls.
 * @module @eddym06/traceagent-tool-scout
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type { FsTarget } from '@eddym06/traceagent-fs'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-system-prompt'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'
import { buildMap, formatMap } from './map.ts'
import type { FileReader } from './map.ts'
import { walkTree } from './walk.ts'
import type { FolderLister, ScoutEntry } from './walk.ts'

export { LANGUAGES, buildMap, formatMap, makeTargets, packageJsonFacts, platformioEnvs, pnpmWorkspaceMembers } from './map.ts'
export type { FileReader, ManifestFacts, MapLimits, ScoutMap } from './map.ts'
export { SKIPPED_FOLDERS, isSkippedFolder, walkTree } from './walk.ts'
export type { FolderLister, ScoutEntry, Walk, WalkLimits, WalkedFolder } from './walk.ts'

export const name = 'tool-scout'
export const inject = ['tools', 'systemPrompt', 'fs']

/** Configuration for `scout`. */
export interface Config {
  /** Deepest folder level walked below the mapped folder. */
  walkDepth?: number
  /** Most files and folders looked at in one walk before it stops. */
  maxEntries?: number
  /** Most child folders listed under one folder in the tree. */
  maxChildren?: number
  /** Most packages listed. */
  maxPackages?: number
  /** Largest manifest read, in bytes; larger ones are named but not read. */
  maxManifestBytes?: number
}

export const Config: z<Config> = z.object({
  walkDepth: z.natural().min(1).default(6),
  maxEntries: z.natural().min(1).default(5000),
  maxChildren: z.natural().min(1).default(25),
  maxPackages: z.natural().min(1).default(40),
  maxManifestBytes: z.natural().min(1).default(262_144),
})

/** The arguments the model passes. */
export interface ScoutArgs {
  readonly path?: string
  readonly depth?: number
  readonly refresh?: boolean
}

/** The result value. */
export interface ScoutValue {
  path: string
  map: string
  files: number
  folders: number
  stopped: boolean
  cached: boolean
}

const DEFAULT_TREE_DEPTH = 2
const MAX_TREE_DEPTH = 6

/** The system prompt section that tells the model when to call `scout`. */
export const SECTION = [
  '## scout',
  'At the start of work in a workspace you have not seen, call scout once before searching or reading: it returns the languages,',
  'manifests and their scripts, packages, entry points, docs, CI, and the folder tree with file counts.',
  'The map is kept for the session, so call it again only with refresh: true after folders were added or moved,',
  'or with path to look deeper into one folder. It does not read source files; use read, grep, or lsp for that.',
].join(' ')

/**
 * Check the arguments before anything is walked.
 * @param args - the call arguments.
 */
export function validateScoutArgs(args: ScoutArgs): void {
  if (args.path !== undefined && (typeof args.path !== 'string' || args.path.length === 0)) throw new Error('path must be a non-empty folder path')
  if (args.depth !== undefined && (!Number.isInteger(args.depth) || args.depth < 1 || args.depth > MAX_TREE_DEPTH)) {
    throw new Error(`depth must be a whole number from 1 to ${String(MAX_TREE_DEPTH)}`)
  }
}

export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Required<Config>
  const cache = new Map<string, Map<string, Omit<ScoutValue, 'cached'>>>()

  ctx.on('session/disposed', (session) => {
    cache.delete(session.id)
  })

  ctx.systemPrompt.section({
    name: 'tool:scout',
    order: ctx.systemPrompt.getSectionOrder('TOOL_SCOUT'),
    text: SECTION,
  })

  const workspaceRoot = async (exec: ToolExecution): Promise<FsTarget> => {
    const sessionCwd = exec.agent?.session.header.cwd
    const sessionId = exec.agent?.session.id
    const isolated = sessionId === undefined
      ? undefined
      : await resolveBranchWorkspaceRoot(ctx.get('workspaceBranchViews'), sessionId, sessionCwd)
    return await ctx.fs.resolve(isolated ?? (sessionCwd === undefined || sessionCwd.length === 0 ? '.' : sessionCwd), { signal: exec.signal })
  }

  ctx.tools.register(defineTool({
    name: 'scout',
    description: 'Map the workspace in one call: languages, manifests and scripts, packages, entry points, docs, CI, and the folder tree with file counts. Kept for the session.',
    parameters: {
      path: { type: 'string', description: 'A folder inside the workspace to map instead of the whole workspace.' },
      depth: { type: 'integer', description: `Folder levels the tree shows, 1 to ${String(MAX_TREE_DEPTH)} (default ${String(DEFAULT_TREE_DEPTH)}).` },
      refresh: { type: 'boolean', description: 'Walk again instead of returning the map kept from earlier in this session.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          map: { type: 'string', required: true },
          files: { type: 'integer', required: true },
          folders: { type: 'integer', required: true },
          stopped: { type: 'boolean', required: true },
          cached: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.cached ? `${value.map}\n(Kept from earlier in this session; pass refresh: true after folders were added or moved.)` : value.map,
      }],
    },
    presentCall: (args: unknown) => {
      const { path } = args as ScoutArgs
      return { card: 'generic', title: `scout${path === undefined ? '' : `: ${path}`}`, kind: 'read' }
    },
    async execute(args: ScoutArgs, exec) {
      validateScoutArgs(args)
      const fs = ctx.fs
      const root = await workspaceRoot(exec)
      const target = args.path === undefined
        ? root
        : await fs.resolve(args.path, { cwd: fs.processPath(root), signal: exec.signal })
      if (!fs.contains(root, target)) throw new Error(`${args.path as string} is outside the workspace; scout maps folders inside it`)
      const info = await fs.stat(target, exec.signal)
      if (info?.type !== 'directory') throw new Error(`${args.path ?? '.'} is not a folder`)
      const depth = args.depth ?? DEFAULT_TREE_DEPTH
      const sessionId = exec.agent?.session.id
      const key = `${String(target.targetKey)}\n${String(depth)}`
      const kept = sessionId === undefined || args.refresh === true ? undefined : cache.get(sessionId)?.get(key)
      if (kept !== undefined) return { ...kept, cached: true }

      const base = fs.processPath(target)
      const resolveRelative = async (relative: string): Promise<FsTarget> => relative === ''
        ? target
        : await fs.resolve(relative, { cwd: base, signal: exec.signal })
      const list: FolderLister = async (relative) => {
        try {
          const entries = await fs.listDir(await resolveRelative(relative), exec.signal)
          return entries.map((entry): ScoutEntry => ({ name: entry.name, type: entry.type }))
        } catch {
          // A folder that cannot be listed (permissions, a broken link) is left out of the map.
          return undefined
        }
      }
      const read: FileReader = async (relative) => {
        try {
          const file = await resolveRelative(relative)
          const stat = await fs.stat(file, exec.signal)
          if (stat?.type !== 'file' || (stat.size !== undefined && stat.size > settings.maxManifestBytes)) return undefined
          return await fs.readText(file, exec.signal)
        } catch {
          // A manifest that cannot be read is named in the map without its facts.
          return undefined
        }
      }
      const walk = await walkTree(list, { maxDepth: settings.walkDepth, maxEntries: settings.maxEntries })
      const map = await buildMap(walk, read, { maxChildren: settings.maxChildren, maxPackages: settings.maxPackages, treeDepth: depth })
      const label = args.path === undefined ? 'the workspace' : args.path
      const value = {
        path: target.displayPath,
        map: formatMap(map, walk, label),
        files: walk.fileCount,
        folders: walk.folders.size,
        stopped: walk.stopped,
      }
      if (sessionId !== undefined) {
        const kept = cache.get(sessionId) ?? new Map<string, Omit<ScoutValue, 'cached'>>()
        kept.set(key, value)
        cache.set(sessionId, kept)
      }
      return { ...value, cached: false }
    },
  }))
}
