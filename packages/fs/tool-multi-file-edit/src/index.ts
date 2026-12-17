/**
 * Model-facing atomic literal editing across several existing UTF-8 files. Paths are
 * resolved, contained, and validated through `ctx.fs`, every write is guarded by the
 * observed version, and one `ctx.executionSafety` transaction restores all of them when
 * any file fails. Structural transformation belongs to a separate tool; this one
 * deliberately requires explicit files and exact literal matches.
 * @module @eddym06/traceagent-tool-multi-file-edit
 */

import type { Context } from '@eddym06/cordis'
import { createUserMessage } from '@eddym06/traceagent-llm'
import { defineTool } from '@eddym06/traceagent-tools'
import type { FsTarget, FsVersion } from '@eddym06/traceagent-fs'
import { rollbackAndRethrow } from '@eddym06/traceagent-execution-safety'
import { formatValidationFailure } from '@eddym06/traceagent-edit-validation'
import { taHomePath } from '@eddym06/traceagent-home-paths'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'
import { boundedPatch } from '@eddym06/traceagent-util-unified-patch'
import { autoCheckpoint, lineDelta, registerCheckpointTools } from './checkpoint.ts'
import type { ToolExecution } from '@eddym06/traceagent-tools'

export const name = 'tool-multi-file-edit'
export const inject = ['tools', 'fs', 'executionSafety', 'systemPrompt', 'editValidation']

/** Largest number of files one call may touch. */
export const MAX_FILES = 100

interface FileEdit {
  readonly file_path: string
  readonly old_string: string
  readonly new_string: string
}

interface MultiFileEditArgs {
  readonly edits: FileEdit[]
  readonly replace_all?: boolean
  readonly preview?: boolean
}

/** One validated file entry: the resolved target plus the literal edit to apply. */
interface PlannedEdit {
  readonly target: FsTarget
  readonly oldString: string
  readonly newString: string
  readonly replaceAll: boolean
}

/** One file's outcome after the operation was validated. */
interface FileOutcome {
  readonly path: string
  readonly matches: number
  readonly lineDelta: number
  readonly linesAdded: number
  readonly linesRemoved: number
}

/** The model-facing result of one multi-file edit. */
interface MultiFileEditValue {
  readonly mode: 'preview' | 'apply'
  readonly atomic: boolean
  readonly changedFiles: number
  readonly files: FileOutcome[]
  /** Bounded unified diff of every file; present only on a preview. */
  readonly diff?: string
}

/**
 * Validate the model arguments the schema cannot express.
 * @param args - the schema-validated raw arguments.
 * @throws Error when the edit list is empty, oversized, blank, or holds a no-op pair. The same file
 *   may appear in several entries: they apply in list order, each seeing the previous result.
 */
export function validateArgs(args: MultiFileEditArgs): void {
  if (!Array.isArray(args.edits) || args.edits.length === 0) throw new Error('edits must contain at least one file edit')
  if (args.edits.length > MAX_FILES) throw new Error(`edits cannot contain more than ${String(MAX_FILES)} entries`)
  for (const edit of args.edits) {
    if (edit.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
    if (edit.old_string.length === 0) throw new Error(`old_string must be a non-empty string for ${edit.file_path}`)
    if (edit.old_string === edit.new_string) throw new Error(`old_string and new_string must differ for ${edit.file_path}`)
  }
}

/**
 * Fold the per-entry outcomes into one row per file, keeping first-seen order. A file edited by
 * several entries reports the summed match and line counts, so `changedFiles` counts files, not entries.
 * @param outcomes - one outcome per applied entry, in application order.
 * @returns one outcome per distinct file path.
 */
export function mergeOutcomes(outcomes: readonly FileOutcome[]): FileOutcome[] {
  const merged = new Map<string, FileOutcome>()
  for (const outcome of outcomes) {
    const prior = merged.get(outcome.path)
    merged.set(outcome.path, prior === undefined
      ? outcome
      : {
        path: outcome.path,
        matches: prior.matches + outcome.matches,
        lineDelta: prior.lineDelta + outcome.lineDelta,
        linesAdded: prior.linesAdded + outcome.linesAdded,
        linesRemoved: prior.linesRemoved + outcome.linesRemoved,
      })
  }
  return [...merged.values()]
}

/**
 * Count the literal occurrences one edit replaces.
 * @param before - the file's content before the edit.
 * @param oldString - the literal text the edit matches.
 * @param replaceAll - whether the edit replaces every match or requires exactly one.
 * @returns the number of occurrences the edit replaces.
 */
export function countMatches(before: string, oldString: string, replaceAll: boolean): number {
  let count = 0
  let index = 0
  while (true) {
    const found = before.indexOf(oldString, index)
    if (found === -1) return count
    count += 1
    if (!replaceAll) return count
    index = found + oldString.length
  }
}

/* jscpd:ignore-start -- ta-tool-ast-grep keeps the same workspace bound; the two tools ship independently and share no package. */
/**
 * The workspace root that bounds one call: the session's own cwd when it has one,
 * otherwise the filesystem provider's default workspace. A session running in an
 * isolated branch view is bounded by that view's directory, so a relative path
 * resolves where the session actually writes and the sandbox policy sees one root.
 * No `process.cwd()` guess is involved, so containment always follows the mounted provider.
 * @param ctx - the plugin context carrying `ctx.fs`.
 * @param exec - the tool-execution context supplying the session and cancellation.
 * @returns the canonical workspace root target.
 */
export async function workspaceTarget(ctx: Context, exec: ToolExecution): Promise<FsTarget> {
  const sessionCwd = exec.agent?.session.header.cwd
  const sessionId = exec.agent?.session.id
  const isolated = sessionId === undefined
    ? undefined
    : await resolveBranchWorkspaceRoot(ctx.get('workspaceBranchViews'), sessionId, sessionCwd)
  return await ctx.fs.resolve(
    isolated ?? (sessionCwd === undefined || sessionCwd.length === 0 ? '.' : sessionCwd),
    { signal: exec.signal },
  )
}
/* jscpd:ignore-end */

/**
 * Resolve every edited path against the workspace, rejecting anything outside it or
 * that is not an existing regular file. Nothing is written until all entries pass.
 * @param ctx - the plugin context carrying `ctx.fs`.
 * @param exec - the tool-execution context supplying cancellation.
 * @param root - the canonical workspace root that bounds this call.
 * @param args - the validated model arguments.
 * @returns the planned edits, in the caller's order.
 */
export async function planEdits(
  ctx: Context,
  exec: ToolExecution,
  root: FsTarget,
  args: MultiFileEditArgs,
): Promise<PlannedEdit[]> {
  const declaredRoot = ctx.fs.processPath(root)
  const planned: PlannedEdit[] = []
  for (const edit of args.edits) {
    const target = await ctx.fs.resolve(edit.file_path, { cwd: declaredRoot, signal: exec.signal })
    if (!ctx.fs.contains(root, target)) {
      throw new Error(`multi_file_edit: path is outside the workspace: ${target.displayPath}`)
    }
    const info = await ctx.fs.stat(target, exec.signal)
    if (info === undefined) throw new Error(`multi_file_edit: path does not exist: ${target.displayPath}`)
    if (info.type !== 'file') throw new Error(`multi_file_edit: target is not a regular file: ${target.displayPath}`)
    planned.push({
      target,
      oldString: edit.old_string,
      newString: edit.new_string,
      replaceAll: args.replace_all ?? false,
    })
  }
  return planned
}

/**
 * Render the model-facing summary.
 * @param value - the operation result.
 * @returns the rendered text.
 */
export function formatResult(value: MultiFileEditValue): string {
  const mode = value.mode === 'preview' ? 'Previewed' : 'Applied'
  const tail = value.mode === 'preview' ? ' (no files changed)' : ' atomically'
  const header = `${mode} literal edits for ${String(value.changedFiles)} file${value.changedFiles === 1 ? '' : 's'}${tail}:`
  const lines = value.files.map(file => `${file.path}  (+${String(file.linesAdded)} -${String(file.linesRemoved)})`)
  const diff = value.diff === undefined || value.diff === '' ? '' : `\n\n${value.diff}`
  return `${header}\n${lines.join('\n')}${diff}`
}

/**
 * Name a file the way a patch header does: relative to the workspace root when it sits
 * inside it, so the header reads `a/src/x.ts` rather than repeating an absolute path.
 * @param displayPath - the file's display path.
 * @param rootDisplayPath - the workspace root's display path.
 * @returns the root-relative path with forward slashes, or the display path when it lies elsewhere.
 */
export function patchPath(displayPath: string, rootDisplayPath: string): string {
  const path = displayPath.replaceAll('\\', '/')
  const root = rootDisplayPath.replaceAll('\\', '/').replace(/\/$/, '')
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path
}

/**
 * Collect each file's content before its first entry and after its last one, keeping
 * first-seen order, so a file edited by several entries shows one combined change.
 * @param steps - one before/after pair per applied entry, in application order.
 * @returns one before/after pair per distinct file path.
 */
export function netChanges(
  steps: readonly { readonly path: string; readonly before: string; readonly after: string }[],
): { path: string; before: string; after: string }[] {
  const net = new Map<string, { path: string; before: string; after: string }>()
  for (const step of steps) {
    const prior = net.get(step.path)
    net.set(step.path, { path: step.path, before: prior?.before ?? step.before, after: step.after })
  }
  return [...net.values()]
}

/** Register the atomic multi-file literal edit tool. */
export function apply(ctx: Context): void {
  // Checkpoint tree: per-session snapshots under the harness home.
  const storeFor = (exec: ToolExecution): { dir: string } | undefined => {
    const id = exec.agent?.session.id
    return id === undefined ? undefined : { dir: taHomePath('checkpoints', String(id)) }
  }
  registerCheckpointTools(ctx, storeFor)

  // Every file edit is preceded by an automatic checkpoint, so any change can be
  // undone with checkpoint_restore. A failure here must never block the edit.
  const saved = new Map<string, string>()
  ctx.on('tools/pre-execute', async (exec, next) => {
    const store = storeFor(exec)
    if (store !== undefined) {
      try {
        const node = await autoCheckpoint(ctx, exec, store)
        if (node !== undefined) saved.set(String(exec.callId), node.id)
      } catch (error: unknown) {
        ctx.logger.warn(`tool-multi-file-edit: automatic checkpoint skipped: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return next()
  })
  // The result carries one line naming the checkpoint, so the model and the
  // Trajectory both show where the pre-edit state was saved.
  ctx.on('tools/post-execute', async (exec, _result, next) => {
    const decision = await next()
    const id = saved.get(String(exec.callId))
    saved.delete(String(exec.callId))
    if (id === undefined || decision.kind !== 'accept') return decision
    const note = createUserMessage({
      content: [{ type: 'text', text: `Checkpoint ${id} holds the state from before this edit; checkpoint_restore ${id} undoes it.` }],
      source: { kind: 'plugin', plugin: 'tool-multi-file-edit', form: 'notice', summary: `checkpoint ${id} before ${exec.name}` },
    })
    return { ...decision, additionalContexts: [...decision.additionalContexts ?? [], note] }
  })

  ctx.systemPrompt.section({
    name: 'tool:multi-file-edit',
    order: ctx.systemPrompt.getSectionOrder('TOOL_EDIT'),
    text: 'Use multi_file_edit only when one exact literal change must be applied to several explicitly named files. It is atomic: if any file is stale, missing, or does not match, every file is restored and the error names the failing entry; one file may have several entries, applied in order. Use ast_search or lsp first when symbol identity or syntax matters.',
  })

  ctx.tools.register(defineTool({
    name: 'multi_file_edit',
    description: 'Apply one exact literal replacement to several existing UTF-8 files atomically. No regex or AST matching is performed.',
    parameters: {
      edits: {
        type: 'array',
        required: true,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            file_path: { type: 'string', required: true, description: 'Existing file, relative to the workspace or absolute.' },
            old_string: { type: 'string', required: true, description: 'Literal text to replace. Must match exactly.' },
            new_string: { type: 'string', required: true, description: 'Literal replacement text.' },
          },
        },
        description: 'One entry per edit. A file may appear in several entries: they apply in order and each sees the previous result. Paths stay inside the workspace.',
      },
      replace_all: { type: 'boolean', description: 'Replace every match in each file. Defaults to false.' },
      preview: { type: 'boolean', description: 'Validate and summarize the complete operation without publishing any file changes.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', required: true, enum: ['preview', 'apply'] },
          atomic: { type: 'boolean', required: true },
          changedFiles: { type: 'number', required: true },
          files: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                matches: { type: 'number', required: true },
                lineDelta: { type: 'number', required: true },
                linesAdded: { type: 'number', required: true },
                linesRemoved: { type: 'number', required: true },
              },
            },
          },
          diff: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: formatResult(value) }],
      presentationMeta: (_args, value) => ({
        fileDeltas: value.files.map(({ path, linesAdded, linesRemoved }) => ({ path, linesAdded, linesRemoved })),
      }),
    },
    async execute(args: MultiFileEditArgs, exec) {
      validateArgs(args)
      const root = await workspaceTarget(ctx, exec)
      const planned = await planEdits(ctx, exec, root, args)
      // The session's standing policy fences every write and the rollback; without it a
      // confining backend falls back to the deployment root and rejects this workspace.
      const sandboxPolicy = await ctx.executionSafety.standingPolicy(exec.agent?.session)
      const transaction = await ctx.executionSafety.begin(
        planned.map(edit => edit.target),
        { signal: exec.signal, ...sandboxPolicy === undefined ? {} : { sandboxPolicy } },
      )
      const outcomes: FileOutcome[] = []
      const steps: { path: string; before: string; after: string }[] = []
      const observed = new Map<string, { target: FsTarget; version: FsVersion }>()
      try {
        for (const [index, edit] of planned.entries()) {
          const info = await ctx.fs.stat(edit.target, exec.signal)
          if (info?.type !== 'file') {
            throw new Error(`multi_file_edit: target is not a regular file: ${edit.target.displayPath}`)
          }
          let outcome: Awaited<ReturnType<typeof ctx.fs.editText>>
          try {
            outcome = await ctx.fs.editText(
              edit.target,
              { oldString: edit.oldString, newString: edit.newString, replaceAll: edit.replaceAll },
              { version: info.version },
              exec.signal,
              sandboxPolicy,
            )
          } catch (error: unknown) {
            // Name the failing entry so the model fixes that one instead of re-checking all of them.
            throw new Error(
              `edit ${String(index + 1)} of ${String(planned.length)} (${edit.target.displayPath}) failed, so every file was left unchanged: ${error instanceof Error ? error.message : String(error)}`,
              { cause: error },
            )
          }
          const delta = lineDelta(outcome.before, outcome.after)
          steps.push({ path: patchPath(edit.target.displayPath, root.displayPath), before: outcome.before, after: outcome.after })
          outcomes.push({
            path: edit.target.displayPath,
            matches: countMatches(outcome.before, edit.oldString, edit.replaceAll),
            lineDelta: outcome.after.split('\n').length - outcome.before.split('\n').length,
            linesAdded: delta.added,
            linesRemoved: delta.removed,
          })
          // A preview leaves the pre-edit version in place, so that is what the
          // observation policy must record; an applied edit records its own result.
          // Several entries may edit one file: a preview keeps the version seen before the FIRST entry.
          const key = String(edit.target.targetKey)
          observed.set(key, {
            target: edit.target,
            version: args.preview === true ? observed.get(key)?.version ?? info.version : outcome.version,
          })
        }
        // Validation runs with every write already landed and the transaction still
        // open, so a failing check restores the tree instead of publishing a break.
        const validation = await ctx.editValidation.verify(exec.signal)
        if (!validation.ok) throw new Error(formatValidationFailure(validation))
      } catch (error: unknown) {
        return await rollbackAndRethrow(transaction, error)
      }
      if (args.preview === true) {
        await transaction.rollback()
      } else {
        transaction.commit()
      }
      for (const entry of observed.values()) {
        ctx.emit('fs/observed', entry.target, { kind: 'present', version: entry.version }, exec)
      }
      const mode: 'preview' | 'apply' = args.preview === true ? 'preview' : 'apply'
      const files = mergeOutcomes(outcomes)
      return {
        mode,
        atomic: true as const,
        changedFiles: files.length,
        files,
        // A preview shows what would change, so the model can check the edit before applying it.
        ...mode === 'preview' ? { diff: boundedPatch(netChanges(steps)) } : {},
      }
    },
  }))
}
