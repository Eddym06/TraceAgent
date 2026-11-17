/**
 * Model-facing path tools over `ctx.fs`: `move_file` (move or rename a file or directory),
 * `copy_file` (copy a file or directory tree), `make_dir`, and `file_info`. File content moves
 * through `readBytes`, `writeBytes`, and `remove`, so every byte-level change fires the same
 * `fs/before-mutate` capture and `fs/observed` events as `write` and `delete`: the change journal
 * records a moved file as one removal plus one creation and undo restores both. Directory
 * creation and removal use `makeDir` and `removeDir`, which carry no file content to restore.
 * Symbolic links and special files are never followed, copied, or moved.
 * @module @eddym06/traceagent-tool-fs/src/path-ops
 */

import { join } from 'node:path'
import type { Context } from '@eddym06/cordis'
import { defineTool } from '@eddym06/traceagent-tools'
import type { GenericCallView, ToolExecution } from '@eddym06/traceagent-tools'
import { FsError } from '@eddym06/traceagent-fs'
import type { FsInfo, FsTarget, FsVersion, FsWriteIntent } from '@eddym06/traceagent-fs'
import type { SandboxExecutionPolicy } from '@eddym06/traceagent-sandbox'
import { sessionResolveOptions } from './session-cwd.ts'
import type { FsSandboxController } from './sandbox.ts'

/** Limits that bound one path operation; both come from the plugin `Config`. */
export interface PathOpsLimits {
  /** Largest single file `move_file` / `copy_file` will read into memory. */
  maxFileBytes: number
  /** Largest number of files plus directories one tree operation may touch. */
  maxEntries: number
}

/** Escalation fields every sandbox-aware path tool may carry. */
interface EscalationArgs {
  sandbox_permissions?: string
  justification?: string
}

/** Validated arguments of `move_file` and `copy_file`. */
interface TransferArgs extends EscalationArgs {
  from: string
  to: string
  overwrite?: boolean
}

/** One file or directory found while walking a source tree, parents before children. */
export interface TreeItem {
  /** Path relative to the tree root, with the platform separator. */
  readonly rel: string
  readonly type: 'file' | 'directory'
  readonly target: FsTarget
  readonly version?: FsVersion
}

/** What a finished transfer did, rendered for the model. */
export interface TransferResult {
  readonly operation: 'move' | 'copy'
  readonly kind: 'file' | 'directory'
  readonly from: string
  readonly to: string
  readonly files: number
  readonly directories: number
  readonly replaced: boolean
}

/**
 * Validate the argument constraints the schema DSL cannot express.
 * @param args - the schema-validated raw arguments.
 * @param tool - the tool name used in diagnostics.
 * @returns the same arguments, once both paths are known to be usable.
 * @throws Error when a path is blank or both paths are identical.
 */
export function parseTransferArgs(args: TransferArgs, tool: string): TransferArgs {
  if (args.from.trim().length === 0) throw new Error(`${tool}: from must be a non-empty string`)
  if (args.to.trim().length === 0) throw new Error(`${tool}: to must be a non-empty string`)
  if (args.from === args.to) throw new Error(`${tool}: from and to are the same path`)
  return args
}

/**
 * Render a transfer for the model.
 * @param result - the finished transfer.
 * @returns the model-facing confirmation text.
 */
export function formatTransfer(result: TransferResult): string {
  const verb = result.operation === 'move' ? 'Moved' : 'Copied'
  const what = result.kind === 'file'
    ? 'file'
    : `directory (${String(result.files)} file${result.files === 1 ? '' : 's'}, ${String(result.directories)} subdirector${result.directories === 1 ? 'y' : 'ies'})`
  return `${verb} ${what}\nfrom: ${result.from}\nto: ${result.to}${result.replaced ? '\nan existing file at the destination was replaced' : ''}`
}

/**
 * Walk a directory tree, parents before children. Symbolic links and special files stop the walk
 * with an error instead of being skipped, so a move never leaves a link behind or drops one silently.
 * @param ctx - the plugin context carrying `ctx.fs`.
 * @param root - the directory to walk.
 * @param maxEntries - the largest number of entries the walk may return.
 * @param signal - cancellation.
 * @returns every file and subdirectory below `root`, relative to it.
 * @throws FsError when an entry is not a regular file or directory, or the tree exceeds `maxEntries`.
 */
export async function walkTree(ctx: Context, root: FsTarget, maxEntries: number, signal: AbortSignal): Promise<TreeItem[]> {
  const items: TreeItem[] = []
  const pending: { dir: FsTarget; rel: string; path: string }[] = [{ dir: root, rel: '', path: ctx.fs.processPath(root) }]
  while (pending.length > 0) {
    const { dir, rel, path } = pending.shift() as { dir: FsTarget; rel: string; path: string }
    for (const entry of await ctx.fs.listDir(dir, signal)) {
      const entryRel = rel === '' ? entry.name : join(rel, entry.name)
      const entryPath = join(path, entry.name)
      // `listDir` reports a link to a file or directory as that file or directory, so the entry's own
      // path is probed without following it.
      const own = await ctx.fs.lstat(entryPath, {}, signal)
      if (entry.type === 'other' || own === undefined || own.type === 'symlink' || own.type === 'other') {
        throw new FsError(
          `cannot process "${entryPath}": it is a symbolic link or special file, which this tool never follows or copies`,
          'FS_NOT_REGULAR_FILE',
        )
      }
      if (items.length >= maxEntries) {
        throw new FsError(`the directory holds more than ${String(maxEntries)} entries; split the operation into smaller directories`, 'FS_TOO_LARGE')
      }
      items.push({
        rel: entryRel,
        type: entry.type,
        target: entry.target,
        ...entry.version === undefined ? {} : { version: entry.version },
      })
      if (entry.type === 'directory') pending.push({ dir: entry.target, rel: entryRel, path: entryPath })
    }
  }
  return items
}

/** Whether `child` lies inside or equals `parent` after path resolution. */
function isInside(ctx: Context, parent: FsTarget, child: FsTarget): boolean {
  return ctx.fs.contains(parent, child)
}

/** A `FsError` for the common refusal: the destination already exists. */
function existsError(displayPath: string, kind: string): FsError {
  return new FsError(
    `cannot write to "${displayPath}": a ${kind} already exists there${kind === 'file' ? '; pass overwrite: true to replace it' : ''}`,
    'FS_EXISTS',
  )
}

/**
 * Register the four path tools and their system-prompt guidance.
 * @param ctx - the plugin context; registrations are effects scoped to it.
 * @param sandbox - the shared sandbox-escalation API.
 * @param limits - the configured size bounds.
 */
export function applyPathTools(ctx: Context, sandbox: FsSandboxController, limits: PathOpsLimits): void {
  const escalation = sandbox.escalationModes.length > 0 ? sandbox.schemaFields() : {}

  async function resolveTarget(path: string, exec: ToolExecution, policy?: SandboxExecutionPolicy): Promise<FsTarget> {
    return await ctx.fs.resolve(path, await sessionResolveOptions(ctx, exec, path, policy?.workspaceRoot))
  }

  /** Copy one file's bytes to `dest`; replaces an existing file only when `overwrite` says so. */
  async function copyOne(
    src: FsTarget,
    dest: FsTarget,
    overwrite: boolean,
    exec: ToolExecution,
    policy: SandboxExecutionPolicy | undefined,
  ): Promise<{ replaced: boolean; version: FsVersion }> {
    const existing = await ctx.fs.stat(dest, exec.signal)
    if (existing !== undefined && existing.type !== 'file') throw existsError(dest.displayPath, existing.type)
    if (existing !== undefined && !overwrite) throw existsError(dest.displayPath, 'file')
    const bytes = await ctx.fs.readBytes(src, exec.signal, limits.maxFileBytes)
    const intent: FsWriteIntent = existing === undefined ? { kind: 'createIfAbsent' } : { kind: 'replaceIfVersion', version: existing.version }
    const outcome = await ctx.fs.writeBytes(dest, bytes, intent, exec.signal, policy)
    ctx.emit('fs/observed', dest, { kind: 'present', version: outcome.version }, exec)
    return { replaced: existing !== undefined, version: outcome.version }
  }

  /** Remove the source file after its copy succeeded, guarded by the version read before the copy. */
  async function removeOne(
    src: FsTarget,
    version: FsVersion,
    exec: ToolExecution,
    policy: SandboxExecutionPolicy | undefined,
  ): Promise<void> {
    await ctx.fs.remove(src, { version }, exec.signal, policy)
    ctx.emit('fs/observed', src, { kind: 'absent' }, exec)
  }

  async function transfer(operation: 'move' | 'copy', rawArgs: TransferArgs, exec: ToolExecution): Promise<TransferResult> {
    const args = parseTransferArgs(rawArgs, operation === 'move' ? 'move_file' : 'copy_file')
    const policy = await sandbox.resolvePolicy(operation === 'move' ? 'move_file' : 'copy_file', args, exec)
    const mapped = <T>(run: () => Promise<T>): Promise<T> => run().catch((error: unknown) => { throw sandbox.mapError(error, policy) })
    const entry = await ctx.fs.lstat(args.from, (await sessionResolveOptions(ctx, exec, args.from, policy?.workspaceRoot)), exec.signal)
    if (entry === undefined) throw new FsError(`cannot ${operation} "${args.from}": it does not exist`, 'FS_NOT_FOUND')
    if (entry.type === 'symlink' || entry.type === 'other') {
      throw new FsError(`cannot ${operation} "${args.from}": it is a symbolic link or special file, which this tool never follows or copies`, 'FS_NOT_REGULAR_FILE')
    }
    const src = await resolveTarget(args.from, exec, policy)
    const dest = await resolveTarget(args.to, exec, policy)
    if (src.targetKey === dest.targetKey) throw new Error(`${operation}_file: from and to resolve to the same path`)
    const overwrite = args.overwrite === true

    if (entry.type === 'file') {
      const copied = await mapped(() => copyOne(src, dest, overwrite, exec, policy))
      if (operation === 'move') {
        try {
          await mapped(() => removeOne(src, entry.version, exec, policy))
        } catch (error: unknown) {
          // The copy landed but the source could not be removed: undo the copy so no duplicate remains.
          if (!copied.replaced) await ctx.fs.remove(dest, undefined, exec.signal, policy).catch(() => undefined)
          throw error
        }
      }
      return { operation, kind: 'file', from: src.displayPath, to: dest.displayPath, files: 1, directories: 0, replaced: copied.replaced }
    }

    // Directory: the destination must not exist, and cannot lie inside the source tree.
    if (isInside(ctx, src, dest)) throw new FsError(`cannot ${operation} "${args.from}" into itself ("${args.to}" is inside it)`, 'FS_IO_ERROR')
    if (await ctx.fs.stat(dest, exec.signal) !== undefined) throw existsError(dest.displayPath, 'path')
    const items = await walkTree(ctx, src, limits.maxEntries, exec.signal)
    const destRoot = ctx.fs.processPath(dest)
    const created: FsTarget[] = []
    const copiedFiles: { target: FsTarget; item: TreeItem }[] = []
    try {
      await mapped(() => ctx.fs.makeDir(dest, exec.signal, policy))
      created.push(dest)
      for (const item of items) {
        const target = await resolveTarget(join(destRoot, item.rel), exec, policy)
        if (item.type === 'directory') {
          await mapped(() => ctx.fs.makeDir(target, exec.signal, policy))
          created.push(target)
        } else {
          await mapped(() => copyOne(item.target, target, false, exec, policy))
          copiedFiles.push({ target, item })
        }
      }
    } catch (error: unknown) {
      // Best-effort cleanup of the partial copy, deepest paths first; the source is untouched.
      for (const { target } of copiedFiles.reverse()) await ctx.fs.remove(target, undefined, exec.signal, policy).catch(() => undefined)
      for (const target of created.reverse()) await ctx.fs.removeDir(target, exec.signal, policy).catch(() => undefined)
      throw error
    }
    const files = items.filter(item => item.type === 'file')
    const directories = items.filter(item => item.type === 'directory')
    if (operation === 'move') {
      try {
        for (const item of files) await mapped(() => removeOne(item.target, item.version as FsVersion, exec, policy))
        for (const item of [...directories].reverse()) await mapped(() => ctx.fs.removeDir(item.target, exec.signal, policy))
        await mapped(() => ctx.fs.removeDir(src, exec.signal, policy))
      } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new FsError(
          `the directory was copied to "${dest.displayPath}" but part of "${src.displayPath}" could not be removed: ${reason}. Both trees now exist; remove the leftover source by hand once you have checked the copy.`,
          'FS_IO_ERROR',
          { cause: error },
        )
      }
    }
    return { operation, kind: 'directory', from: src.displayPath, to: dest.displayPath, files: files.length, directories: directories.length, replaced: false }
  }

  const transferParameters = (verb: string) => ({
    from: { type: 'string', required: true, description: `Existing file or directory to ${verb}.` },
    to: { type: 'string', required: true, description: 'Final path of the result, not its parent directory. Missing parent directories are created.' },
    overwrite: { type: 'boolean', description: 'Replace an existing destination FILE. A destination directory is never replaced. Defaults to false.' },
    ...escalation,
  } as const)

  const transferOutput = {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        operation: { type: 'string', required: true, enum: ['move', 'copy'] },
        kind: { type: 'string', required: true, enum: ['file', 'directory'] },
        from: { type: 'string', required: true },
        to: { type: 'string', required: true },
        files: { type: 'number', required: true },
        directories: { type: 'number', required: true },
        replaced: { type: 'boolean', required: true },
      },
    },
    render: (_args: unknown, value: TransferResult) => [{ type: 'text' as const, text: formatTransfer(value) }],
  } as const

  ctx.systemPrompt.section({
    name: 'tool:path-ops',
    order: ctx.systemPrompt.getSectionOrder('TOOL_PATH_OPS'),
    text: ({ scope }) => ctx.tools.get('move_file', scope) === undefined
      ? ''
      : 'Use move_file to rename or move a file or a whole directory, copy_file to duplicate one, make_dir to create a directory, and file_info to check whether a path exists and what it is before acting on it; prefer them over shell commands such as mv, cp, mkdir, or ls, because they keep the change journal and undo accurate. They never follow symbolic links, never replace a directory, and move_file / copy_file refuse a destination that already exists unless overwrite is true for a file.',
  })

  ctx.tools.register(defineTool({
    name: 'move_file',
    description: 'Move or rename one file or one whole directory tree. Also use it to rename in place: give the new path. Symbolic links are refused.',
    parameters: transferParameters('move or rename'),
    output: transferOutput,
    async execute(args: TransferArgs, exec) { return await transfer('move', args, exec) },
    presentCall(args): GenericCallView {
      return { card: 'generic', title: `Move ${args.from} → ${args.to}`, kind: 'move', locations: [{ path: args.from }, { path: args.to }] }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'copy_file',
    description: 'Copy one file or one whole directory tree to a new path, leaving the original in place. Symbolic links are refused.',
    parameters: transferParameters('copy'),
    output: transferOutput,
    async execute(args: TransferArgs, exec) { return await transfer('copy', args, exec) },
    presentCall(args): GenericCallView {
      return { card: 'generic', title: `Copy ${args.from} → ${args.to}`, kind: 'copy', locations: [{ path: args.from }, { path: args.to }] }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'make_dir',
    description: 'Create a directory and any missing parent directories. Succeeds without change when the directory already exists.',
    parameters: {
      path: { type: 'string', required: true, description: 'Directory to create.' },
      ...escalation,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          created: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.created ? `Created directory\n${value.path}` : `Directory already exists, nothing changed\n${value.path}` }],
    },
    async execute(args: { path: string } & EscalationArgs, exec) {
      if (args.path.trim().length === 0) throw new Error('path must be a non-empty string')
      const policy = await sandbox.resolvePolicy('make_dir', args, exec)
      const target = await resolveTarget(args.path, exec, policy)
      const created = await ctx.fs.makeDir(target, exec.signal, policy).catch((error: unknown) => { throw sandbox.mapError(error, policy) })
      return { path: target.displayPath, created }
    },
    presentCall(args): GenericCallView {
      return { card: 'generic', title: `Create directory ${args.path}`, kind: 'edit', locations: [{ path: args.path }] }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'file_info',
    description: 'Report whether a path exists and what it is: type (file, directory, symbolic link), size in bytes, and for a directory its number of files and subdirectories. Never reads file content.',
    parameters: {
      path: { type: 'string', required: true, description: 'Path to inspect.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          exists: { type: 'boolean', required: true },
          type: { type: 'string', required: true, enum: ['file', 'directory', 'symlink', 'other', 'missing'] },
          size: { type: 'number' },
          files: { type: 'number' },
          directories: { type: 'number' },
          linksTo: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: formatInfo(value) }],
    },
    async execute(args: { path: string }, exec) {
      if (args.path.trim().length === 0) throw new Error('path must be a non-empty string')
      const options = await sessionResolveOptions(ctx, exec, args.path)
      const entry = await ctx.fs.lstat(args.path, options.cwd === undefined ? {} : { cwd: options.cwd }, exec.signal)
      const target = await ctx.fs.resolve(args.path, options)
      if (entry === undefined) return { path: target.displayPath, exists: false, type: 'missing' as const }
      let info: FsInfo | undefined
      if (entry.type === 'symlink') info = await ctx.fs.stat(target, exec.signal)
      const base = { path: target.displayPath, exists: true, ...entry.size === undefined ? {} : { size: entry.size } }
      if (entry.type === 'symlink') {
        return { ...base, type: 'symlink' as const, linksTo: `${target.displayPath} (${info?.type ?? 'missing'})` }
      }
      if (entry.type !== 'directory') return { ...base, type: entry.type }
      const children = await ctx.fs.listDir(target, exec.signal)
      return {
        path: target.displayPath,
        exists: true,
        type: 'directory' as const,
        files: children.filter(child => child.type === 'file').length,
        directories: children.filter(child => child.type === 'directory').length,
      }
    },
    presentCall(args): GenericCallView {
      return { card: 'generic', title: `Inspect ${args.path}`, kind: 'read', locations: [{ path: args.path }] }
    },
  }))
}

/** One `file_info` result as the model sees it. */
interface InfoValue {
  readonly path: string
  readonly exists: boolean
  readonly type: string
  readonly size?: number
  readonly files?: number
  readonly directories?: number
  readonly linksTo?: string
}

/**
 * Render one `file_info` result.
 * @param value - the inspected path.
 * @returns the model-facing text.
 */
export function formatInfo(value: InfoValue): string {
  if (!value.exists) return `${value.path}\nDoes not exist`
  const lines = [value.path, `Type: ${value.type}`]
  if (value.size !== undefined && value.type === 'file') lines.push(`Size: ${String(value.size)} bytes`)
  if (value.files !== undefined) lines.push(`Contains: ${String(value.files)} file${value.files === 1 ? '' : 's'}, ${String(value.directories ?? 0)} subdirector${value.directories === 1 ? 'y' : 'ies'}`)
  if (value.linksTo !== undefined) lines.push(`Links to: ${value.linksTo}`)
  return lines.join('\n')
}
