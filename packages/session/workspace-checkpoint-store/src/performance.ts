import { appendFile, mkdir } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { dirname, isAbsolute } from 'node:path'
import type { CheckpointStore } from './types.ts'

/** A kind of checkpoint work that is timed. */
export type CheckpointOperation = 'capture' | 'restore' | 'gc'

/** Timing of one checkpoint operation. */
export interface PerformanceEntry {
  time: string
  operation: CheckpointOperation
  durationMs: number
  ok: boolean
}

/**
 * Append one timing entry to the performance log.
 * @param path - performance log file.
 * @param entry - timing to append.
 */
export async function appendCheckpointPerformance(path: string, entry: PerformanceEntry): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await appendFile(path, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 })
}

/**
 * Timing never changes a checkpoint result, even when the local log is unwritable.
 * @param store - checkpoint store to read and write.
 * @param path - path to work on.
 * @param write - writes one chunk of output.
 * @returns the store, wrapped so each call is timed.
 */
export function withCheckpointPerformanceLog(
  store: CheckpointStore,
  path: string | undefined,
  write: typeof appendCheckpointPerformance = appendCheckpointPerformance,
): CheckpointStore {
  if (path === undefined) return store
  if (!isAbsolute(path)) throw new Error('checkpoint performance log path must be absolute')
  const timed = async <T>(operation: CheckpointOperation, action: () => Promise<T>): Promise<T> => {
    const started = performance.now()
    let ok = false
    try {
      const result = await action()
      ok = true
      return result
    } finally {
      try {
        await write(path, {
          time: new Date().toISOString(), operation,
          durationMs: +(performance.now() - started).toFixed(2), ok,
        })
      } catch {
        // Local diagnostics cannot turn a completed capture into a failed turn.
      }
    }
  }
  return {
    ...store,
    capture: options => timed('capture', () => store.capture(options)),
    captureMapped: options => timed('capture', () => store.captureMapped(options)),
    beginTurnCapture: options => timed('capture', () => store.beginTurnCapture(options)),
    restore: (id, options) => timed('restore', () => store.restore(id, options)),
    gc: () => timed('gc', () => store.gc()),
  }
}
