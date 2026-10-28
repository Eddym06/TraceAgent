/** Required performance gate for capturing a workspace at the start of a turn. */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { runBuiltBenchmarkWorker } from '../support/built-worker.ts'
import { LARGE_FILES, SMALL_FILES } from './workspace-checkpoint.constants.ts'
import type { WorkspaceCheckpointWorkerReport } from './workspace-checkpoint.worker.ts'

/** Fresh processes per workspace size; the median enforces each budget. */
const ATTEMPTS = 3
/** A stuck child is reaped well before the outer test deadline. */
const WORKER_TIMEOUT_MS = 400_000
/**
 * Growth of an unchanged capture when the workspace grows 4×. Linear work gives 4 (measured 3.8–4.0);
 * 6 leaves room for variance and cache effects without admitting clearly superlinear cost.
 */
const MAX_WARM_GROWTH_FOR_4X_FILES = 6
/**
 * Unchanged capture divided by first capture of the same workspace. Measured 0.03–0.05 on
 * the reference machine (10k–40k files); 0.15 fails if reuse of recorded hashes stops working.
 */
const MAX_WARM_TO_COLD_RATIO = 0.15

const WORKER = join(import.meta.dirname, '..', '.dsh-build', 'workspace-checkpoint', 'workspace-checkpoint.worker.js')

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)] as number
}

async function measure(files: number): Promise<{ warmMs: number; coldMs: number; editedMs: number; reports: readonly WorkspaceCheckpointWorkerReport[] }> {
  const reports: WorkspaceCheckpointWorkerReport[] = []
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const root = await mkdtemp(join(tmpdir(), 'ta-bench-checkpoint-'))
    try {
      const run = await runBuiltBenchmarkWorker<WorkspaceCheckpointWorkerReport>({
        worker: WORKER, args: [root, String(files)], timeoutMs: WORKER_TIMEOUT_MS,
      })
      if (run.report === undefined) throw new Error(`checkpoint worker failed (exit ${String(run.exitCode)}, timed out ${String(run.timedOut)}): ${run.stderr}`)
      reports.push(run.report)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
  return {
    warmMs: median(reports.map(report => median([...report.warmMs]))),
    coldMs: median(reports.map(report => report.coldMs)),
    editedMs: median(reports.map(report => report.editedMs)),
    reports,
  }
}

it('keeps an unchanged capture linear in the number of files and far cheaper than the first one', async () => {
  const small = await measure(SMALL_FILES)
  const large = await measure(LARGE_FILES)
  const growth = large.warmMs / small.warmMs
  const warmToCold = large.warmMs / large.coldMs
  process.stdout.write(`${JSON.stringify({
    workload: 'workspace-checkpoint',
    small: { files: SMALL_FILES, warmMs: small.warmMs, coldMs: small.coldMs, editedMs: small.editedMs },
    large: { files: LARGE_FILES, warmMs: large.warmMs, coldMs: large.coldMs, editedMs: large.editedMs },
    growth,
    warmToCold,
    budgets: { maxGrowth: MAX_WARM_GROWTH_FOR_4X_FILES, maxWarmToCold: MAX_WARM_TO_COLD_RATIO },
    peakRssMb: Math.max(...large.reports.map(report => report.peakRssMb)),
  })}\n`)
  expect(growth, 'unchanged capture growth for 4× files (median)').toBeLessThanOrEqual(MAX_WARM_GROWTH_FOR_4X_FILES)
  expect(warmToCold, 'unchanged capture ÷ first capture, large workspace (median)').toBeLessThanOrEqual(MAX_WARM_TO_COLD_RATIO)
})
