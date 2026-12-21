/**
 * Isolated worker that drives `multi_file_edit` through the shipped filesystem,
 * execution-safety, and edit-validation services, the way an agent's tool call does.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { Context } from '@eddym06/cordis'
import EditValidation from '@eddym06/traceagent-edit-validation'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import { ToolCallId } from '@eddym06/traceagent-llm'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import * as MultiFileEdit from '@eddym06/traceagent-tool-multi-file-edit'
import ToolRuntime from '@eddym06/traceagent-tools'
import { assertBuiltBenchmarkRuntime } from '../support/built-worker.ts'
import { FAULT_ROUNDS, LINES_PER_FILE } from './transactional-edit.constants.ts'

/** Timings, model-visible sizes, and recovery counts from one worker process. */
export interface TransactionalEditWorkerReport {
  readonly files: number
  /** Wall time of the preview call, which validates and diffs without writing. */
  readonly previewMs: number
  /** UTF-8 bytes of the preview result the model receives. */
  readonly previewBytes: number
  /** Wall time of the applied call: transaction, writes, validation, commit. */
  readonly applyMs: number
  /** UTF-8 bytes of the applied result the model receives. */
  readonly applyBytes: number
  /** Wall time of each failed call, from the call to the restored workspace. */
  readonly rollbackMs: readonly number[]
  /** Files edited before the failing entry, summed over every failed call. */
  readonly rolledBackFiles: number
  /** Of those, files whose bytes match their content before the failed call. */
  readonly restoredFiles: number
  readonly peakRssMb: number
}

/**
 * Deterministic content of file `index`.
 * @param index - the file number.
 * @param marker - the value on the line every edit rewrites.
 * @returns about 4 KB of TypeScript-like text.
 */
function contentOf(index: number, marker: string): string {
  const lines = Array.from({ length: LINES_PER_FILE }, (_, line) => `export const value${String(line)} = ${String(index * LINES_PER_FILE + line)}`)
  lines[LINES_PER_FILE / 2] = `export const marker = '${marker}'`
  return `${lines.join('\n')}\n`
}

/** The path of file `index` relative to the workspace. */
const relativePath = (index: number): string => join('src', `module${String(index)}.ts`)

/**
 * Run one `multi_file_edit` call.
 * @param ctx - the mounted context.
 * @param id - the call id.
 * @param args - the tool arguments.
 * @returns the result, its wall time, and its model-visible size.
 */
async function call(ctx: Context, id: string, args: unknown): Promise<{ isError: boolean; ms: number; bytes: number }> {
  const start = performance.now()
  const result = await ctx.tools.execute({ callId: ToolCallId(id), name: 'multi_file_edit', arguments: args, signal: new AbortController().signal })
  const ms = performance.now() - start
  const text = result.content.map(block => block.type === 'text' ? block.text : '').join('')
  return { isError: result.isError, ms, bytes: Buffer.byteLength(text, 'utf8') }
}

/**
 * Edits that replace `from` with `to` on the marker line of every file.
 * @param files - how many files.
 * @param from - the current marker.
 * @param to - the new marker.
 * @returns the `edits` argument.
 */
function edits(files: number, from: string, to: string): { file_path: string; old_string: string; new_string: string }[] {
  return Array.from({ length: files }, (_, index) => ({ file_path: relativePath(index), old_string: `marker = '${from}'`, new_string: `marker = '${to}'` }))
}

async function main(): Promise<void> {
  assertBuiltBenchmarkRuntime(import.meta.url, {
    '@eddym06/traceagent-tool-multi-file-edit': import.meta.resolve('@eddym06/traceagent-tool-multi-file-edit'),
    '@eddym06/traceagent-execution-safety': import.meta.resolve('@eddym06/traceagent-execution-safety'),
    '@eddym06/traceagent-fs-local': import.meta.resolve('@eddym06/traceagent-fs-local'),
  })
  const [root, filesArgument] = process.argv.slice(2) as [string, string]
  const files = Number(filesArgument)
  await mkdir(join(root, 'src'), { recursive: true })
  await Promise.all(Array.from({ length: files }, async (_, index) => { await writeFile(join(root, relativePath(index)), contentOf(index, 'v0')) }))

  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety)
  await ctx.plugin(EditValidation)
  await ctx.plugin(MultiFileEdit)

  const preview = await call(ctx, 'preview', { edits: edits(files, 'v0', 'v1'), preview: true })
  const apply = await call(ctx, 'apply', { edits: edits(files, 'v0', 'v1') })
  if (preview.isError || apply.isError) throw new Error('the preview or the applied edit failed')

  const rollbackMs: number[] = []
  let rolledBackFiles = 0
  let restoredFiles = 0
  for (let round = 0; round < FAULT_ROUNDS; round += 1) {
    // Every file but the last edits cleanly; the last names a string its file lacks, so the call fails and rolls back.
    const failing = edits(files, 'v1', `v${String(round + 2)}`)
    failing[files - 1] = { file_path: relativePath(files - 1), old_string: 'absent', new_string: 'never written' }
    const fault = await call(ctx, `fault-${String(round)}`, { edits: failing })
    if (!fault.isError) throw new Error('the failing edit was applied')
    rollbackMs.push(fault.ms)
    rolledBackFiles += files - 1
    for (let index = 0; index < files - 1; index += 1) {
      if (await readFile(join(root, relativePath(index)), 'utf8') === contentOf(index, 'v1')) restoredFiles += 1
    }
  }

  const report: TransactionalEditWorkerReport = {
    files,
    previewMs: preview.ms,
    previewBytes: preview.bytes,
    applyMs: apply.ms,
    applyBytes: apply.bytes,
    rollbackMs,
    rolledBackFiles,
    restoredFiles,
    peakRssMb: process.resourceUsage().maxRSS / 1024,
  }
  process.stdout.write(`${JSON.stringify(report)}\n`)
}

await main()
