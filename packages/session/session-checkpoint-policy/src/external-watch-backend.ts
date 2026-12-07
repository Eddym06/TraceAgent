/**
 * Recursive directory watcher that runs in a worker thread. `fs.watch` costs
 * the thread that owns it about 0.3 ms of CPU per event even for directories
 * the policy excludes, and a package install can raise tens of thousands of
 * them; keeping the watcher off the main thread leaves the event loop at its
 * idle latency during such a burst (measured in the Agent Note).
 * @module @eddym06/traceagent-session-checkpoint-policy/external-watch-backend
 */

import { Worker } from 'node:worker_threads'

/** One group of changed paths, coalesced by the worker over `batchMs`. */
export interface WatchBatch {
  /** Distinct root-relative paths with `/` separators, in first-seen order. */
  readonly paths: readonly string[]
  /**
   * The operating system dropped events, or the batch hit `maxBatchPaths`: the
   * paths are a lower bound of what changed, never the complete list.
   */
  readonly overflow: boolean
  /** The root itself was reported, which signals a delete, move, or replace of the root. */
  readonly rootEvent: boolean
}

/** Callbacks a running watcher invokes. They must not throw. */
export interface WatchHandlers {
  /** Called with each coalesced batch. */
  onBatch(batch: WatchBatch): void
  /** The watcher reported an error but may still be running. */
  onError(message: string): void
  /** The watcher stopped without `stop()` being called. */
  onExit(reason: string): void
}

/** A running watcher. */
export interface WatchHandle {
  /** Whether the watcher thread still runs. */
  readonly alive: boolean
  /**
   * Ask the watcher to deliver everything it has coalesced and wait for it.
   * @param timeoutMs - longest wait.
   * @returns whether the watcher answered within the timeout.
   */
  flush(timeoutMs: number): Promise<boolean>
  /** Stop the watcher and resolve once its thread has exited. */
  stop(): Promise<void>
}

/** Source of watchers; substituting it lets a test inject a dying or overflowing watcher. */
export interface WatchBackend {
  /**
   * Start watching `root` recursively.
   * @param root - absolute directory.
   * @param handlers - batch, error, and exit callbacks.
   * @returns the handle once the watcher is established.
   * @throws when the directory cannot be watched.
   */
  start(root: string, handlers: WatchHandlers): Promise<WatchHandle>
}

/** Messages the worker thread posts to the main thread. */
type WorkerMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'failed'; readonly message?: string }
  | { readonly type: 'batch'; readonly paths?: string[]; readonly overflow?: boolean; readonly rootEvent?: boolean }
  | { readonly type: 'error'; readonly message?: string }
  | { readonly type: 'flushed'; readonly id: number }

/** Options of {@link createWorkerWatchBackend}. */
export interface WorkerWatchOptions {
  /** Coalescing window, in milliseconds. */
  readonly batchMs: number
  /** Distinct paths one batch may hold before it reports overflow. */
  readonly maxBatchPaths: number
  /** Directory names whose contents the worker drops before they reach the main thread. */
  readonly excludedDirectories: readonly string[]
  /** Longest wait for the worker thread to exit after `stop()` before terminating it. */
  readonly stopTimeoutMs: number
  /**
   * Replaces the built-in watcher script. It receives `workerData` with `root`, `batchMs`, `maxBatchPaths`
   * and `excluded`, and speaks the same messages. Only tests that need a worker that fails or hangs set it.
   */
  readonly source?: string
}

// The worker source is a string so it survives bundling: a bundled build has no
// stable file for a separate worker entry. It uses no backslash literal so the
// template needs no escaping.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads')
const fs = require('node:fs')
const path = require('node:path')
const root = workerData.root
const skip = new Set(workerData.excluded.map(name => name.toLowerCase()))
const separator = String.fromCharCode(92)
let pending = new Set()
let overflow = false
let rootEvent = false
let timer = null
let watcher = null
function excluded(relative) {
  const parts = relative.split('/')
  for (let index = 0; index < parts.length - 1; index += 1) {
    if (skip.has(parts[index].toLowerCase())) return true
  }
  return false
}
function flush() {
  timer = null
  if (pending.size === 0 && !overflow && !rootEvent) return
  const message = { type: 'batch', paths: Array.from(pending), overflow, rootEvent }
  pending = new Set()
  overflow = false
  rootEvent = false
  parentPort.postMessage(message)
}
function schedule() {
  if (timer === null) timer = setTimeout(flush, workerData.batchMs)
}
try {
  // A recursive fs.watch does not throw for a missing root on Linux, so the root
  // is verified here instead of leaving the refusal to the watcher.
  if (!fs.statSync(root).isDirectory()) throw new Error('watch root is not a directory: ' + root)
  watcher = fs.watch(root, { recursive: true }, (event, name) => {
    if (name === null || name === undefined) {
      overflow = true
      schedule()
      return
    }
    const text = String(name)
    if (path.isAbsolute(text)) {
      rootEvent = true
      schedule()
      return
    }
    const relative = text.split(separator).join('/')
    if (excluded(relative)) return
    if (pending.size >= workerData.maxBatchPaths) {
      overflow = true
    } else {
      pending.add(relative)
    }
    schedule()
  })
  watcher.on('error', error => {
    parentPort.postMessage({ type: 'error', message: String(error && error.message ? error.message : error) })
  })
  parentPort.postMessage({ type: 'ready' })
} catch (error) {
  parentPort.postMessage({ type: 'failed', message: String(error && error.message ? error.message : error) })
}
parentPort.on('message', message => {
  if (message.type === 'flush') {
    if (timer !== null) clearTimeout(timer)
    flush()
    parentPort.postMessage({ type: 'flushed', id: message.id })
  } else if (message.type === 'stop') {
    if (timer !== null) clearTimeout(timer)
    try { if (watcher !== null) watcher.close() } catch (error) { /* closing a watcher that already failed has nothing left to release */ }
    process.exit(0)
  }
})
`

/**
 * Create the worker-thread watcher backend.
 * @param options - coalescing and exclusion settings.
 * @returns a backend whose handles stop only after their worker thread exited.
 */
export function createWorkerWatchBackend(options: WorkerWatchOptions): WatchBackend {
  return {
    start(root, handlers) {
      const worker = new Worker(options.source ?? WORKER_SOURCE, {
        eval: true,
        workerData: {
          root,
          batchMs: options.batchMs,
          maxBatchPaths: options.maxBatchPaths,
          excluded: [...options.excludedDirectories],
        },
      })
      // An unreferenced worker never keeps the process alive if a caller forgets to stop it.
      worker.unref()
      let ready = false
      let stopping = false
      let exited = false
      let nextFlush = 0
      const flushWaiters = new Map<number, () => void>()
      const exitWaiters: Array<() => void> = []
      const releaseWaiters = (): void => {
        for (const release of flushWaiters.values()) release()
        flushWaiters.clear()
        for (const release of exitWaiters.splice(0)) release()
      }
      return new Promise<WatchHandle>((resolve, reject) => {
        const handle: WatchHandle = {
          get alive() {
            return !exited
          },
          flush(timeoutMs) {
            if (exited) return Promise.resolve(false)
            const id = nextFlush
            nextFlush += 1
            return new Promise<boolean>((done) => {
              const timer = setTimeout(() => {
                flushWaiters.delete(id)
                done(false)
              }, timeoutMs)
              flushWaiters.set(id, () => {
                clearTimeout(timer)
                done(!exited)
              })
              worker.postMessage({ type: 'flush', id })
            })
          },
          async stop() {
            stopping = true
            if (exited) return
            const gone = new Promise<void>((done) => { exitWaiters.push(done) })
            worker.postMessage({ type: 'stop' })
            const timer = setTimeout(() => { void worker.terminate() }, options.stopTimeoutMs)
            await gone
            clearTimeout(timer)
          },
        }
        worker.on('message', (message: WorkerMessage) => {
          if (message.type === 'ready') {
            ready = true
            resolve(handle)
          } else if (message.type === 'failed') {
            void worker.terminate()
            reject(new Error(message.message ?? 'watcher failed to start'))
          } else if (message.type === 'batch') {
            handlers.onBatch({ paths: message.paths ?? [], overflow: message.overflow === true, rootEvent: message.rootEvent === true })
          } else if (message.type === 'error') {
            handlers.onError(message.message ?? 'watcher error')
          } else {
            flushWaiters.get(message.id)?.()
            flushWaiters.delete(message.id)
          }
        })
        worker.on('error', (error) => {
          if (!ready) reject(error)
          else if (!stopping) handlers.onExit(error.message)
        })
        worker.on('exit', (code) => {
          exited = true
          releaseWaiters()
          if (!ready) reject(new Error(`watcher worker exited with code ${code} before it was ready`))
          else if (!stopping) handlers.onExit(`watcher worker exited with code ${code}`)
        })
      })
    },
  }
}
