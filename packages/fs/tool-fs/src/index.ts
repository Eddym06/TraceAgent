/**
 * Model-facing read, read_image, write, edit, replace_lines, and delete tools over `ctx.fs`. This package owns schemas, validation,
 * read windows, formatting, and observation events, never a concrete provider. An optional
 * event policy supplies mutation guards; without one the tools use unconditional provider calls.
 * @module @eddym06/traceagent-tool-fs
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type {} from '@eddym06/traceagent-user-approval'
import { applyReadTool, READ_LIMIT, STREAM_MIN_SIZE } from './read.ts'
import { applyWriteTool } from './write.ts'
import { applyEditTool } from './edit.ts'
import { applyReplaceLinesTool } from './replace-lines.ts'
import { applyDeleteTool } from './delete.ts'
import { applyPathTools } from './path-ops.ts'
import { applyReadImageTool } from './read-image.ts'
import { READ_MAX_BYTES, READ_MAX_LINE_LENGTH } from './read-render.ts'
import { FsSandboxController } from './sandbox.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-fs'

/** Services required by the filesystem tool suite. */
export const inject = ['tools', 'fs', 'systemPrompt']

/** Plugin config (all optional — `Config` supplies the defaults). */
export interface Config {
  /** Default and maximum number of lines returned by one `read` call. */
  readLimit?: number
  /** Maximum characters returned for a single line before truncation. */
  readMaxLineLength?: number
  /** Maximum bytes returned for the selected lines of one `read` call. */
  readMaxBytes?: number
  /** Files at or above this size stream instead of loading whole into memory. */
  readStreamMinSize?: number
  /** Answer a repeated `read` of an unchanged window with a short note instead of the text again. */
  readCache?: boolean
  /**
   * Byte budget of the whole-file texts a session shares with its subagents, so a file read at the
   * same version is not read again from the backend; 0 turns sharing off.
   */
  readSharedCacheBytes?: number
  /** Largest single file `move_file` and `copy_file` read into memory, in bytes. */
  pathOpsMaxFileBytes?: number
  /** Largest number of files plus directories one `move_file` or `copy_file` tree operation may touch. */
  pathOpsMaxEntries?: number
}

/** Default budget of the file texts a session shares with its subagents: 32 MiB. */
const READ_SHARED_CACHE_BYTES = 32 * 1024 * 1024
/** Default bound on one file moved or copied through memory: 64 MiB. */
const PATH_OPS_MAX_FILE_BYTES = 64 * 1024 * 1024
/** Default bound on the entries of one directory move or copy. */
const PATH_OPS_MAX_ENTRIES = 2000

export const Config: z<Config> = z.object({
  readLimit: z.number().default(READ_LIMIT),
  readMaxLineLength: z.number().default(READ_MAX_LINE_LENGTH),
  readMaxBytes: z.number().default(READ_MAX_BYTES),
  readStreamMinSize: z.number().default(STREAM_MIN_SIZE),
  readCache: z.boolean().default(true),
  readSharedCacheBytes: z.number().default(READ_SHARED_CACHE_BYTES),
  pathOpsMaxFileBytes: z.number().default(PATH_OPS_MAX_FILE_BYTES),
  pathOpsMaxEntries: z.number().default(PATH_OPS_MAX_ENTRIES),
})

/** The shape after schemastery applied the defaults. */
type ResolvedConfig = Required<Config>

/** Every read cap counts lines/chars/bytes — a positive integer, or windowing arithmetic misbehaves silently. */
function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`tool-fs: ${name} must be a positive integer`)
  }
}

/** Register the full `read`/`write`/`edit`/`replace_lines`/`delete` tool suite, plus `read_image` while `attachments` is mounted. */
export function apply(ctx: Context, config: Config): void {
  // schemastery (Config) has already filled every defaulted field.
  const resolved = config as ResolvedConfig
  assertPositiveInteger('readLimit', resolved.readLimit)
  assertPositiveInteger('readMaxLineLength', resolved.readMaxLineLength)
  assertPositiveInteger('readMaxBytes', resolved.readMaxBytes)
  assertPositiveInteger('readStreamMinSize', resolved.readStreamMinSize)
  assertPositiveInteger('pathOpsMaxFileBytes', resolved.pathOpsMaxFileBytes)
  if (!Number.isInteger(resolved.readSharedCacheBytes) || resolved.readSharedCacheBytes < 0) {
    throw new Error('tool-fs: readSharedCacheBytes must be a non-negative integer')
  }
  assertPositiveInteger('pathOpsMaxEntries', resolved.pathOpsMaxEntries)
  applyReadTool(ctx, {
    limit: resolved.readLimit,
    maxLineLength: resolved.readMaxLineLength,
    maxBytes: resolved.readMaxBytes,
    streamMinSize: resolved.readStreamMinSize,
    cache: resolved.readCache,
    sharedBytes: resolved.readSharedCacheBytes,
  })
  // read_image is composition-conditional: without a mounted attachment store
  // the deployment cannot durably commit image bytes, so the tool never
  // registers; the execute body keeps a defensive re-check for direct callers.
  ctx.inject(['attachments'], (imageCtx) => {
    applyReadImageTool(imageCtx)
  })
  // One escalation API shared by every mutating tool: advertisement gating,
  // per-call policy resolution, and denial-marker mapping, all keyed off whether
  // the mounted ctx.fs confines (ctx.fs.sandboxMode).
  const sandbox = new FsSandboxController(ctx)
  applyWriteTool(ctx, sandbox)
  applyEditTool(ctx, sandbox)
  applyReplaceLinesTool(ctx, sandbox)
  applyDeleteTool(ctx, sandbox)
  applyPathTools(ctx, sandbox, { maxFileBytes: resolved.pathOpsMaxFileBytes, maxEntries: resolved.pathOpsMaxEntries })
}
