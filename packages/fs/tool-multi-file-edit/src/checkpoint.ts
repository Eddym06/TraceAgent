/**
 * Edit checkpoints: a per-session tree of file snapshots the model can return to.
 *
 * A checkpoint records the exact bytes of the files it names. Each new one is a
 * child of the session's current position, so restoring an earlier checkpoint
 * and editing on from there starts a branch instead of overwriting history. No
 * Git is involved: blobs and the tree live under the harness home, and files
 * are read and written only through `ctx.fs`, so the workspace fence applies.
 * @module @eddym06/traceagent-tool-multi-file-edit/checkpoint
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@eddym06/cordis'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type { FsTarget } from '@eddym06/traceagent-fs'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'

/** Largest file one checkpoint will capture. */
export const MAX_CHECKPOINT_FILE_BYTES = 8 * 1024 * 1024
/** Largest number of files one checkpoint may name. */
export const MAX_CHECKPOINT_FILES = 200

/** One captured file: workspace-relative path and the blob holding its bytes. */
interface CheckpointFile {
  readonly path: string
  readonly existed: boolean
  readonly hash?: string
}

/** One node of the tree. */
export interface CheckpointNode {
  readonly id: string
  readonly parent: string | null
  readonly label: string
  readonly createdAt: string
  readonly files: readonly CheckpointFile[]
  /** Saved by the harness before an edit, not by the model. */
  readonly auto?: boolean
}

/** Persisted tree of one session. */
interface CheckpointTree {
  head: string | null
  next: number
  nodes: CheckpointNode[]
}

/** Where one session's checkpoints live. */
export interface CheckpointStore {
  /** Directory of the session: `tree.json` plus `blobs/`. */
  readonly dir: string
}

/** Serializes tree updates per store, so parallel edits cannot overwrite each other's node. */
const locks = new Map<string, Promise<unknown>>()
function locked<T>(store: CheckpointStore, work: () => Promise<T>): Promise<T> {
  const run = (locks.get(store.dir) ?? Promise.resolve()).then(work, work)
  const tail = run.catch(() => undefined)
  locks.set(store.dir, tail)
  void tail.then(() => { if (locks.get(store.dir) === tail) locks.delete(store.dir) })
  return run
}

/** Read the tree, or an empty one when nothing was recorded yet. */
async function loadTree(store: CheckpointStore): Promise<CheckpointTree> {
  try {
    return JSON.parse(await readFile(join(store.dir, 'tree.json'), 'utf8')) as CheckpointTree
  } catch {
    return { head: null, next: 1, nodes: [] }
  }
}

async function saveTree(store: CheckpointStore, tree: CheckpointTree): Promise<void> {
  await mkdir(store.dir, { recursive: true })
  await writeFile(join(store.dir, 'tree.json'), JSON.stringify(tree, null, 2))
}

async function putBlob(store: CheckpointStore, bytes: Uint8Array): Promise<string> {
  const hash = createHash('sha256').update(bytes).digest('hex')
  await mkdir(join(store.dir, 'blobs'), { recursive: true })
  await writeFile(join(store.dir, 'blobs', hash), bytes)
  return hash
}

function getBlob(store: CheckpointStore, hash: string): Promise<Buffer> {
  return readFile(join(store.dir, 'blobs', hash))
}

/** Files tracked by a node and by every ancestor of it. */
function trackedPaths(tree: CheckpointTree, from: string | null): string[] {
  const seen = new Set<string>()
  const byId = new Map(tree.nodes.map(node => [node.id, node]))
  for (let id = from; id !== null;) {
    const node = byId.get(id)
    if (node === undefined) break
    for (const file of node.files) seen.add(file.path)
    id = node.parent
  }
  return [...seen]
}

/** Render the tree, children indented under their parent, with the current position marked. */
export function renderTree(tree: { head: string | null; nodes: readonly CheckpointNode[] }): string {
  if (tree.nodes.length === 0) return 'No checkpoints yet.'
  const children = new Map<string | null, CheckpointNode[]>()
  for (const node of tree.nodes) children.set(node.parent, [...children.get(node.parent) ?? [], node])
  const lines: string[] = []
  const walk = (parent: string | null, depth: number): void => {
    for (const node of children.get(parent) ?? []) {
      const marker = node.id === tree.head ? ' <- current' : ''
      const count = `${String(node.files.length)} file${node.files.length === 1 ? '' : 's'}`
      lines.push(`${'  '.repeat(depth)}${node.id}  ${node.auto === true ? '[auto] ' : ''}${node.label}  (${count})${marker}`)
      walk(node.id, depth + 1)
    }
  }
  walk(null, 0)
  return lines.join('\n')
}

/** Count added and removed lines between two texts, ignoring order (a cheap summary, not a diff). */
export function lineDelta(before: string, after: string): { added: number; removed: number } {
  const count = (text: string): Map<string, number> => {
    const map = new Map<string, number>()
    for (const line of text.split('\n')) map.set(line, (map.get(line) ?? 0) + 1)
    return map
  }
  const a = count(before)
  const b = count(after)
  let added = 0
  let removed = 0
  for (const [line, n] of b) added += Math.max(0, n - (a.get(line) ?? 0))
  for (const [line, n] of a) removed += Math.max(0, n - (b.get(line) ?? 0))
  return { added, removed }
}

/**
 * The root a checkpoint reads and restores through: the session's isolated branch view when
 * it has one, so the restored bytes land where the session writes, and otherwise its logical cwd.
 * @param ctx - the plugin context carrying `ctx.fs`.
 * @param exec - the tool-execution context supplying the session and cancellation.
 * @returns the canonical root target.
 */
async function workspaceRoot(ctx: Context, exec: ToolExecution): Promise<FsTarget> {
  const cwd = exec.agent?.session.header.cwd
  const sessionId = exec.agent?.session.id
  const isolated = sessionId === undefined
    ? undefined
    : await resolveBranchWorkspaceRoot(ctx.get('workspaceBranchViews'), sessionId, cwd)
  return await ctx.fs.resolve(isolated ?? (cwd === undefined || cwd.length === 0 ? '.' : cwd), { signal: exec.signal })
}

async function fileTarget(ctx: Context, exec: ToolExecution, root: FsTarget, path: string): Promise<FsTarget> {
  const target = await ctx.fs.resolve(path, { cwd: ctx.fs.processPath(root), signal: exec.signal })
  if (!ctx.fs.contains(root, target)) throw new Error(`checkpoint: path is outside the workspace: ${target.displayPath}`)
  return target
}

/** Workspace-relative key of a target, with forward slashes. */
function relativeKey(ctx: Context, root: FsTarget, target: FsTarget): string {
  const base = ctx.fs.processPath(root).replace(/\\/g, '/').replace(/\/$/, '')
  const full = ctx.fs.processPath(target).replace(/\\/g, '/')
  return full.startsWith(`${base}/`) ? full.slice(base.length + 1) : full
}

async function readCurrent(ctx: Context, exec: ToolExecution, target: FsTarget): Promise<Uint8Array | undefined> {
  const info = await ctx.fs.stat(target, exec.signal)
  if (info === undefined) return undefined
  if (info.type !== 'file') throw new Error(`checkpoint: not a regular file: ${target.displayPath}`)
  return await ctx.fs.readBytes(target, exec.signal, MAX_CHECKPOINT_FILE_BYTES)
}

/** Maps one execution to its session's store, or undefined without a session. */
export type StoreResolver = (exec: ToolExecution) => CheckpointStore | undefined

/** Most automatic checkpoints kept per session; older automatic ones are dropped first. */
export const MAX_AUTO_CHECKPOINTS = 100

/**
 * Append a checkpoint of `names` under the current head and persist the tree.
 * @param ctx - plugin context carrying `ctx.fs`.
 * @param exec - the call on whose behalf the files are read.
 * @param store - the session's store.
 * @param tree - the loaded tree; mutated and saved.
 * @param names - files to capture.
 * @param label - optional label.
 * @returns the new node.
 */
async function captureCheckpoint(
  ctx: Context, exec: ToolExecution, store: CheckpointStore, tree: CheckpointTree,
  names: readonly string[], label: string | undefined, auto = false,
): Promise<CheckpointNode> {
  const root = await workspaceRoot(ctx, exec)
  const files: CheckpointFile[] = []
  for (const name of [...new Set(names)]) {
    const target = await fileTarget(ctx, exec, root, name)
    const path = relativeKey(ctx, root, target)
    const bytes = await readCurrent(ctx, exec, target)
    files.push(bytes === undefined ? { path, existed: false } : { path, existed: true, hash: await putBlob(store, bytes) })
  }
  const trimmed = label?.trim()
  const node: CheckpointNode = {
    id: `cp-${String(tree.next)}`,
    parent: tree.head,
    label: trimmed === undefined || trimmed === '' ? 'checkpoint' : trimmed,
    createdAt: new Date().toISOString(),
    files,
    ...auto ? { auto: true } : {},
  }
  tree.nodes.push(node)
  tree.head = node.id
  tree.next += 1
  await saveTree(store, tree)
  return node
}

/** Paths an edit-like call is about to change, or an empty list for any other call. */
export function editedPaths(name: string, args: unknown): string[] {
  const value = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>
  if (name === 'edit' || name === 'write' || name === 'replace_lines' || name === 'delete') return typeof value.file_path === 'string' ? [value.file_path] : []
  if (name === 'multi_file_edit' && Array.isArray(value.edits) && value.preview !== true) {
    return value.edits.flatMap(entry => (typeof (entry as { file_path?: unknown }).file_path === 'string' ? [(entry as { file_path: string }).file_path] : []))
  }
  return []
}

/**
 * Save the files a mutating call is about to change, so the edit can be undone.
 * It records nothing when the head already holds the same content for every file,
 * and never lets a checkpoint failure block the edit itself.
 * @param ctx - plugin context.
 * @param exec - the pending call.
 * @param store - the session's store.
 * @returns the new node, or undefined when nothing was recorded.
 */
export function autoCheckpoint(ctx: Context, exec: ToolExecution, store: CheckpointStore): Promise<CheckpointNode | undefined> {
  return locked(store, () => autoCheckpointUnlocked(ctx, exec, store))
}

async function autoCheckpointUnlocked(ctx: Context, exec: ToolExecution, store: CheckpointStore): Promise<CheckpointNode | undefined> {
  const names = editedPaths(exec.name, exec.arguments).slice(0, MAX_CHECKPOINT_FILES)
  if (names.length === 0) return undefined
  const tree = await loadTree(store)
  const head = tree.nodes.find(node => node.id === tree.head)
  const root = await workspaceRoot(ctx, exec)
  let same = head !== undefined
  for (const name of names) {
    const target = await fileTarget(ctx, exec, root, name)
    const path = relativeKey(ctx, root, target)
    const bytes = await readCurrent(ctx, exec, target)
    const held = head?.files.find(file => file.path === path)
    const now = bytes === undefined ? undefined : createHash('sha256').update(bytes).digest('hex')
    if (held === undefined || (held.existed ? held.hash : undefined) !== now) same = false
  }
  if (same) return undefined
  const node = await captureCheckpoint(ctx, exec, store, tree, names, `before ${exec.name}: ${names.join(', ')}`.slice(0, 200), true)
  const autos = tree.nodes.filter(entry => entry.auto === true)
  if (autos.length > MAX_AUTO_CHECKPOINTS) {
    // Only leaf automatic nodes are dropped, so no child is orphaned.
    const parents = new Set(tree.nodes.map(entry => entry.parent))
    const drop = autos.find(entry => !parents.has(entry.id) && entry.id !== tree.head)
    if (drop !== undefined) {
      tree.nodes = tree.nodes.filter(entry => entry.id !== drop.id)
      await saveTree(store, tree)
    }
  }
  return node
}

/**
 * Register the checkpoint tools.
 * @param ctx - the plugin context carrying `ctx.fs`.
 * @param storeFor - maps one execution to its session's store.
 */
export function registerCheckpointTools(ctx: Context, storeFor: StoreResolver): void {
  const need = (exec: ToolExecution): CheckpointStore => {
    const store = storeFor(exec)
    if (store === undefined) throw new Error('checkpoints need a session; none is bound to this call')
    return store
  }

  ctx.tools.register(defineTool({
    name: 'checkpoint',
    description: 'Save the current content of the named files as a checkpoint you can return to. Checkpoints form a tree: each one is a child of where you are now. Omit `files` to re-save every file earlier checkpoints already track.',
    parameters: {
      label: { type: 'string', description: 'Short note on what state this is, for example "tests pass".' },
      files: { type: 'array', items: { type: 'string' }, description: 'Files to capture, relative to the workspace or absolute. Files that do not exist yet are recorded as absent.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { id: { type: 'string', required: true }, parent: { type: 'string' }, files: { type: 'number', required: true } },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Saved ${value.id}${value.parent === undefined ? '' : ` (child of ${value.parent})`} with ${String(value.files)} file(s).`,
      }],
    },
    async execute(args: { label?: string; files?: string[] }, exec) {
      const store = need(exec)
      return locked(store, async () => {
        const tree = await loadTree(store)
        const names = args.files !== undefined && args.files.length > 0 ? args.files : trackedPaths(tree, tree.head)
        if (names.length === 0) throw new Error('name the files to capture: no earlier checkpoint tracks any')
        if (names.length > MAX_CHECKPOINT_FILES) throw new Error(`a checkpoint cannot capture more than ${String(MAX_CHECKPOINT_FILES)} files`)
        const node = await captureCheckpoint(ctx, exec, store, tree, names, args.label)
        const parent = node.parent ?? undefined
        const id = node.id
        const files = node.files
        return { id, ...parent === undefined ? {} : { parent }, files: files.length }
      })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'checkpoint_list',
    description: 'Show the checkpoint tree of this session and which checkpoint you are on.',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { tree: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.tree }],
    },
    async execute(_args: Record<string, never>, exec) {
      return { tree: renderTree(await loadTree(need(exec))) }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'checkpoint_diff',
    description: 'Compare the files of a checkpoint (default: the current one) with their present content. Reports which files changed and how many lines were added or removed.',
    parameters: { id: { type: 'string', description: 'Checkpoint id such as cp-2. Defaults to the current checkpoint.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { report: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.report }],
    },
    async execute(args: { id?: string }, exec) {
      const store = need(exec)
      const tree = await loadTree(store)
      const id = args.id ?? tree.head
      const node = tree.nodes.find(entry => entry.id === id)
      if (node === undefined) throw new Error(id === null ? 'no checkpoints yet' : `unknown checkpoint: ${id}`)
      const root = await workspaceRoot(ctx, exec)
      const lines: string[] = []
      for (const file of node.files) {
        const target = await fileTarget(ctx, exec, root, file.path)
        const now = await readCurrent(ctx, exec, target)
        if (!file.existed) {
          lines.push(now === undefined ? `${file.path}: absent in both` : `${file.path}: created since (absent at ${node.id})`)
          continue
        }
        const saved = await getBlob(store, file.hash as string)
        if (now === undefined) {
          lines.push(`${file.path}: deleted since`)
        } else if (Buffer.compare(saved, Buffer.from(now)) === 0) {
          lines.push(`${file.path}: unchanged`)
        } else {
          const delta = lineDelta(saved.toString('utf8'), Buffer.from(now).toString('utf8'))
          lines.push(`${file.path}: changed (+${String(delta.added)} -${String(delta.removed)} lines)`)
        }
      }
      return { report: `Since ${node.id}:\n${lines.join('\n')}` }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'checkpoint_restore',
    description: 'Put every file of a checkpoint back exactly as it was saved (files that did not exist then are removed) and move to that checkpoint. Later checkpoints stay in the tree; new ones branch from here. Applied atomically: if any file fails, none change.',
    parameters: { id: { type: 'string', required: true, description: 'Checkpoint id such as cp-2.' } },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { restored: { type: 'number', required: true }, removed: { type: 'number', required: true }, id: { type: 'string', required: true } },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Restored ${String(value.restored)} file(s) and removed ${String(value.removed)} from ${value.id}; it is now the current checkpoint.`,
      }],
    },
    async execute(args: { id: string }, exec) {
      const store = need(exec)
      return locked(store, async () => {
        const tree = await loadTree(store)
        const node = tree.nodes.find(entry => entry.id === args.id)
        if (node === undefined) throw new Error(`unknown checkpoint: ${args.id}`)
        const root = await workspaceRoot(ctx, exec)
        const targets: FsTarget[] = []
        for (const file of node.files) targets.push(await fileTarget(ctx, exec, root, file.path))
        const sandboxPolicy = await ctx.executionSafety.standingPolicy(exec.agent?.session)
        const transaction = await ctx.executionSafety.begin(
          targets,
          { signal: exec.signal, ...sandboxPolicy === undefined ? {} : { sandboxPolicy } },
        )
        let restored = 0
        let removed = 0
        try {
          for (const [index, file] of node.files.entries()) {
            const target = targets[index] as FsTarget
            if (file.existed) {
              await ctx.fs.writeBytes(target, await getBlob(store, file.hash as string), undefined, exec.signal, sandboxPolicy)
              restored += 1
            } else if (await ctx.fs.stat(target, exec.signal) !== undefined) {
              await ctx.fs.remove(target, undefined, exec.signal, sandboxPolicy)
              removed += 1
            }
          }
        } catch (error: unknown) {
          await transaction.rollback()
          throw error
        }
        transaction.commit()
        tree.head = node.id
        await saveTree(store, tree)
        return { restored, removed, id: node.id }
      })
    },
  }))
}
