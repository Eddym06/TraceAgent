/** Isolated worker that captures a synthetic workspace the way a turn start does. */

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import type { CheckpointManifest } from '@eddym06/traceagent-workspace-checkpoint-store'
import { assertBuiltBenchmarkRuntime } from '../support/built-worker.ts'
import { EDITED_FILES, FILES_PER_DIRECTORY, WARM_CAPTURES } from './workspace-checkpoint.constants.ts'

/** Timings and memory from one worker process. */
export interface WorkspaceCheckpointWorkerReport {
  readonly files: number
  readonly coldMs: number
  readonly warmMs: readonly number[]
  readonly editedMs: number
  readonly peakRssMb: number
}

/** Files written at once while building the workspace, below host descriptor limits. */
const WRITE_BATCH = 200

function pathOf(workspace: string, index: number): string {
  return join(workspace, `d${String(Math.floor(index / FILES_PER_DIRECTORY))}`, `f${String(index)}.txt`)
}

/** Deterministic content of file `index`: about 4 KB, unique per file. */
function contentOf(index: number, revision: number): string {
  return `// file ${String(index)} revision ${String(revision)}\n${'x'.repeat(4000)}\n`
}

async function populate(root: string, files: number): Promise<void> {
  const directories = Math.ceil(files / FILES_PER_DIRECTORY)
  for (let directory = 0; directory < directories; directory += 1) {
    await mkdir(join(root, `d${String(directory)}`), { recursive: true })
  }
  for (let first = 0; first < files; first += WRITE_BATCH) {
    await Promise.all(Array.from({ length: Math.min(WRITE_BATCH, files - first) }, async (_, offset) => {
      await writeFile(pathOf(root, first + offset), contentOf(first + offset, 0))
    }))
  }
}

async function main(): Promise<void> {
  assertBuiltBenchmarkRuntime(import.meta.url, {
    '@eddym06/traceagent-workspace-checkpoint-store': import.meta.resolve('@eddym06/traceagent-workspace-checkpoint-store'),
  })
  const [root, filesArgument] = process.argv.slice(2) as [string, string]
  const files = Number(filesArgument)
  const workspace = join(root, 'workspace')
  await populate(workspace, files)
  const store = await createCheckpointStore({ storePath: join(root, 'store') })
  const capture = async (previousManifest?: CheckpointManifest): Promise<CheckpointManifest> => await store.capture({
    roots: [workspace], branchId: 'b', sessionId: 's', hashScope: 'bench', ...previousManifest === undefined ? {} : { previousManifest },
  })
  const timed = async (previous?: CheckpointManifest): Promise<{ manifest: CheckpointManifest; ms: number }> => {
    const start = performance.now()
    const manifest = await capture(previous)
    return { manifest, ms: performance.now() - start }
  }
  const cold = await timed()
  let previous = cold.manifest
  const warmMs: number[] = []
  for (let round = 0; round < WARM_CAPTURES; round += 1) {
    const warm = await timed(previous)
    previous = warm.manifest
    warmMs.push(warm.ms)
  }
  await Promise.all(Array.from({ length: EDITED_FILES }, async (_, offset) => {
    const index = Math.floor(offset * files / EDITED_FILES)
    await writeFile(pathOf(workspace, index), contentOf(index, 1))
  }))
  const edited = await timed(previous)
  const report: WorkspaceCheckpointWorkerReport = {
    files, coldMs: cold.ms, warmMs, editedMs: edited.ms, peakRssMb: process.resourceUsage().maxRSS / 1024,
  }
  process.stdout.write(`${JSON.stringify(report)}\n`)
}

await main()
