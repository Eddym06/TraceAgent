/**
 * Required gate for the transactional multi-file edit path: what an atomic edit
 * costs in model context, how long it takes, and whether a failed edit restores
 * every file it already wrote.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { runBuiltBenchmarkWorker } from '../support/built-worker.ts'
import { ciTimeBudget } from '../support/calibration.ts'
import { LARGE_FILES, SMALL_FILES } from './transactional-edit.constants.ts'
import type { TransactionalEditWorkerReport } from './transactional-edit.worker.ts'

/** Fresh processes per edit size; the median enforces each budget. */
const ATTEMPTS = 3
/** A stuck child is reaped well before the outer test deadline. */
const WORKER_TIMEOUT_MS = 120_000
/** Growth of applied-edit time when the edit touches 4× the files. Linear work gives 4; 6 leaves room for variance. */
const MAX_APPLY_GROWTH_FOR_4X_FILES = 6
/** Growth of the preview result size for 4× the files. The diff is capped, so it must stay well below linear. */
const MAX_PREVIEW_BYTES_GROWTH_FOR_4X_FILES = 2
/** Growth of the applied result size for 4× the files. It lists every file, so linear (4) plus headroom. */
const MAX_APPLY_BYTES_GROWTH_FOR_4X_FILES = 5
/** Reference expectations for the large edit, in ms; converted to CI budgets by {@link ciTimeBudget}. */
const EXPECTED_LARGE_APPLY_MS = 150
const EXPECTED_LARGE_ROLLBACK_MS = 200
/** Every file written before a failure must be restored. */
const REQUIRED_RESTORE_RATE = 1

const WORKER = join(import.meta.dirname, '..', '.ta-build', 'transactional-edit', 'transactional-edit.worker.js')

/**
 * The middle value.
 * @param values - the samples.
 * @returns the median.
 */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)] as number
}

/**
 * Run the worker in fresh processes for one edit size.
 * @param files - files per edit.
 * @returns medians and the raw reports.
 */
async function measure(files: number) {
  const reports: TransactionalEditWorkerReport[] = []
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const root = await mkdtemp(join(tmpdir(), 'ta-bench-transactional-edit-'))
    try {
      const run = await runBuiltBenchmarkWorker<TransactionalEditWorkerReport>({ worker: WORKER, args: [root, String(files)], timeoutMs: WORKER_TIMEOUT_MS })
      if (run.report === undefined) throw new Error(`transactional-edit worker failed (exit ${String(run.exitCode)}, timed out ${String(run.timedOut)}): ${run.stderr}`)
      reports.push(run.report)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
  return {
    previewMs: median(reports.map(report => report.previewMs)),
    applyMs: median(reports.map(report => report.applyMs)),
    rollbackMs: median(reports.map(report => median(report.rollbackMs))),
    previewBytes: median(reports.map(report => report.previewBytes)),
    applyBytes: median(reports.map(report => report.applyBytes)),
    restoreRate: reports.reduce((sum, report) => sum + report.restoredFiles, 0) / reports.reduce((sum, report) => sum + report.rolledBackFiles, 0),
    peakRssMb: Math.max(...reports.map(report => report.peakRssMb)),
  }
}

it('keeps an atomic multi-file edit linear, its preview bounded, and every failed edit fully restored', async () => {
  const small = await measure(SMALL_FILES)
  const large = await measure(LARGE_FILES)
  const applyGrowth = large.applyMs / small.applyMs
  const previewBytesGrowth = large.previewBytes / small.previewBytes
  const applyBytesGrowth = large.applyBytes / small.applyBytes
  const budgets = {
    maxApplyGrowth: MAX_APPLY_GROWTH_FOR_4X_FILES,
    maxPreviewBytesGrowth: MAX_PREVIEW_BYTES_GROWTH_FOR_4X_FILES,
    maxApplyBytesGrowth: MAX_APPLY_BYTES_GROWTH_FOR_4X_FILES,
    largeApplyMs: ciTimeBudget(EXPECTED_LARGE_APPLY_MS),
    largeRollbackMs: ciTimeBudget(EXPECTED_LARGE_ROLLBACK_MS),
    restoreRate: REQUIRED_RESTORE_RATE,
  }
  process.stdout.write(`${JSON.stringify({ workload: 'transactional-edit', small: { files: SMALL_FILES, ...small }, large: { files: LARGE_FILES, ...large }, applyGrowth, previewBytesGrowth, applyBytesGrowth, budgets })}\n`)
  expect(small.restoreRate, 'files restored after a failed edit, small (all samples)').toBe(REQUIRED_RESTORE_RATE)
  expect(large.restoreRate, 'files restored after a failed edit, large (all samples)').toBe(REQUIRED_RESTORE_RATE)
  expect(applyGrowth, 'applied edit time growth for 4× files (median)').toBeLessThanOrEqual(MAX_APPLY_GROWTH_FOR_4X_FILES)
  expect(previewBytesGrowth, 'preview result size growth for 4× files (median)').toBeLessThanOrEqual(MAX_PREVIEW_BYTES_GROWTH_FOR_4X_FILES)
  expect(applyBytesGrowth, 'applied result size growth for 4× files (median)').toBeLessThanOrEqual(MAX_APPLY_BYTES_GROWTH_FOR_4X_FILES)
  expect(large.applyMs, 'large applied edit (median ms)').toBeLessThanOrEqual(budgets.largeApplyMs)
  expect(large.rollbackMs, 'large failed edit and rollback (median ms)').toBeLessThanOrEqual(budgets.largeRollbackMs)
})
