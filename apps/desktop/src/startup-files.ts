/**
 * Reads the files a Desktop launch needs before the Host asks for them. Opening a
 * file Windows has not opened since it was written or cached is slow, and the Host
 * opens its modules one at a time.
 * @module
 */

import { existsSync, readFile, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runtimePath } from './runtime-tree.ts'

/** Runtime-relative list written at packaging time from a recorded Host launch. */
export const STARTUP_FILES = 'startup-files.json'

/** Concurrent reads; the default pool of 4 took more than twice as long and 32 was no faster. */
const READ_THREADS = '16'

/**
 * Read every listed file once and discard its contents. Call it before the process
 * uses asynchronous filesystem operations, because the first one fixes the size of its thread pool.
 * @param root - Runtime resource directory.
 * @returns the number of files read once all reads settle; 0 for a runtime without a list. It never rejects.
 */
export function readStartupFiles(root: string): Promise<number> {
  const list = join(root, STARTUP_FILES)
  if (!existsSync(list)) return Promise.resolve(0)
  let paths: string[]
  try {
    paths = (JSON.parse(readFileSync(list, 'utf8')) as string[]).map(path => runtimePath(root, path))
  } catch (error) {
    // The list only saves time; the Host reports a runtime that is really damaged.
    console.warn(error)
    return Promise.resolve(0)
  }
  const configured = process.env.UV_THREADPOOL_SIZE
  process.env.UV_THREADPOOL_SIZE = configured ?? READ_THREADS
  const reads = paths.map(path => new Promise<number>((resolve) => {
    readFile(path, (error) => { resolve(error === null ? 1 : 0) })
  }))
  // The Host is a child of this process and keeps its own default.
  if (configured === undefined) delete process.env.UV_THREADPOOL_SIZE
  return Promise.all(reads).then(results => results.reduce((sum, read) => sum + read, 0))
}
