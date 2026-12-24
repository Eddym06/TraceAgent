/**
 * Host half of the Desktop launch timing log: stages, plugin state changes, and
 * a one-second heartbeat that shows what a slow boot is waiting on.
 * @module
 */

import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const HEARTBEAT_MS = 1000

/** Recorder for one Host boot. */
export interface HostStartupLog {
  /** Append one record with the milliseconds since the Host process started. */
  record(stage: string, detail?: Readonly<Record<string, unknown>>): void
  /** Stop the heartbeat and close the log; call after the last record. */
  stop(): void
}

/**
 * Open the Host side of the launch timing log in `<Harness home>/desktop`.
 * A project outside `<Harness home>/profiles` (development) records nothing.
 * @param projectDir - absolute Desktop profile directory.
 * @returns the recorder. A log that cannot be written never fails the boot.
 */
export function openHostStartupLog(projectDir: string): HostStartupLog {
  const profiles = dirname(projectDir)
  if (basename(profiles) !== 'profiles') return { record: () => {}, stop: () => {} }
  const directory = join(dirname(profiles), 'desktop')
  let file: number | undefined
  try {
    mkdirSync(directory, { recursive: true })
    // One descriptor for the whole boot: opening the file per record cost over 100 ms of a launch.
    file = openSync(join(directory, 'startup.jsonl'), 'a')
  } catch {
    // An unwritable directory loses the timing record, not the boot.
  }
  const record: HostStartupLog['record'] = (stage, detail = {}) => {
    if (file === undefined) return
    try {
      writeSync(file, `${JSON.stringify({
        at: new Date().toISOString(), source: 'host', ms: Math.round(performance.now()), stage, ...detail,
      })}\n`)
    } catch {
      // A full or read-only disk loses the timing record, not the boot.
    }
  }
  let previous = performance.now()
  let usage = process.cpuUsage()
  // A gap well above the period means the thread was busy; low CPU with a normal gap means it was waiting.
  const heartbeat = setInterval(() => {
    const now = performance.now()
    const used = process.cpuUsage(usage)
    usage = process.cpuUsage()
    const waiting: Record<string, number> = {}
    for (const name of process.getActiveResourcesInfo()) waiting[name] = (waiting[name] ?? 0) + 1
    record('heartbeat', { gapMs: Math.round(now - previous), cpuMs: Math.round((used.user + used.system) / 1000), waiting })
    previous = now
  }, HEARTBEAT_MS)
  heartbeat.unref()
  return {
    record,
    stop: () => {
      clearInterval(heartbeat)
      if (file !== undefined) closeSync(file)
      file = undefined
    },
  }
}
