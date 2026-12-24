/**
 * Append-only timing log of Desktop launches. The Desktop Host appends its own
 * records to the same file, so one launch can be read end to end.
 * @module
 */

import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** File name of the launch timing log inside the Desktop state directory. */
export const STARTUP_LOG_FILE = 'startup.jsonl'

/** Size above which the previous log is moved aside before a new launch. */
const ROTATE_BYTES = 2 * 1024 * 1024

/**
 * Open the timing log for one launch. Writes are synchronous so a launch that
 * hangs or is killed keeps every stage it reached.
 * @param directory - Desktop state directory that receives the log.
 * @returns a recorder taking the stage name. A log that cannot be written never fails the launch.
 */
export function openStartupLog(directory: string): (stage: string) => void {
  let file: string | undefined
  try {
    mkdirSync(directory, { recursive: true })
    file = join(directory, STARTUP_LOG_FILE)
    if (statSync(file).size > ROTATE_BYTES) renameSync(file, `${file}.1`)
  } catch {
    // Only the directory or a first-launch missing file can fail here; appends below report nothing either way.
  }
  return (stage) => {
    if (file === undefined) return
    const record = { at: new Date().toISOString(), source: 'app', ms: Math.round(performance.now()), stage }
    try {
      appendFileSync(file, `${JSON.stringify(record)}\n`)
    } catch {
      // A full or read-only disk loses the timing record, not the launch.
    }
  }
}
