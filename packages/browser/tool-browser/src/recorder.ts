/**
 * rrweb session recording. The page runs rrweb's recorder (a DOM mutation
 * stream, not video), events flow through a Playwright binding into a bounded
 * in-memory log per tab, and a long-poll `pull` lets the UI mirror the live page
 * or replay it later. Late joiners start from the newest full snapshot.
 * @module @eddym06/traceagent-tool-browser/src/recorder
 */

import { createRequire } from 'node:module'
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs'
import type { WriteStream } from 'node:fs'
import { dirname, join } from 'node:path'
import type { RecordedEvent, ReplayPull } from './contract.ts'

/** rrweb event type numbers used here. */
const FULL_SNAPSHOT = 2
const CUSTOM = 5
/** How long after its last pull a live view still counts as open; the viewer polls well inside this. */
const WATCH_WINDOW_MS = 15_000

/** Binding name the page calls with a JSON batch of rrweb events. */
export const RECORD_BINDING = '__taRec'

let cachedBundle: string | undefined

/**
 * The rrweb UMD bundle, read once from the installed package.
 * @returns the script source.
 */
export function rrwebBundle(): string {
  if (cachedBundle !== undefined) return cachedBundle
  const require = createRequire(import.meta.url)
  const entry = require.resolve('rrweb')
  cachedBundle = readFileSync(join(dirname(entry), 'rrweb.umd.min.cjs'), 'utf8')
  return cachedBundle
}

/** Recorder options that shape what leaves the page. */
export interface RecorderOptions {
  /** Replace every typed character in inputs with `*` before it leaves the page. */
  readonly maskAllInputs?: boolean
}

/**
 * The init script that starts rrweb in every frame. Passwords are always
 * masked; `.ta-private` / `.rr-block` elements are dropped from the stream.
 * @param options - masking options.
 * @returns script source, bundle first.
 */
export function recorderInitScript(options: RecorderOptions = {}): string {
  const mask = options.maskAllInputs === true ? 'true' : 'false'
  return `${rrwebBundle()}
;(() => {
  if (!window.rrweb || window.__taRecStarted) return
  window.__taRecStarted = true
  const buf = []
  let timer = 0
  const flush = () => {
    timer = 0
    if (!buf.length) return
    const batch = buf.splice(0, buf.length)
    try { if (typeof window.${RECORD_BINDING} === 'function') window.${RECORD_BINDING}(JSON.stringify(batch)) } catch (e) {}
  }
  const start = () => {
    window.rrweb.record({
      emit(e) { buf.push(e); if (!timer) timer = setTimeout(flush, 90) },
      recordCrossOriginIframes: true,
      inlineStylesheet: true,
      collectFonts: false,
      recordCanvas: true,
      checkoutEveryNms: 20000,
      blockClass: 'rr-block',
      blockSelector: '.ta-private',
      maskInputOptions: { password: true },
      maskAllInputs: ${mask},
      slimDOMOptions: { script: true, comment: true, headFavicon: true, headWhitespace: true, headMetaSocial: true, headMetaRobots: true, headMetaHttpEquiv: true, headMetaAuthorship: true, headMetaVerification: true },
      sampling: { mousemove: false, mouseInteraction: true, scroll: 120, media: 800, input: 'last', canvas: 2 },
    })
    window.addEventListener('pagehide', flush)
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
})()`
}

interface Waiter {
  readonly wake: () => void
}

/** One tab's event log. */
export class TabLog {
  private events: RecordedEvent[] = []
  private base = 0
  private waiters = new Set<Waiter>()
  private file: WriteStream | undefined
  private fileBytes = 0
  private bytes = 0
  private lastRead = Number.NEGATIVE_INFINITY

  constructor(
    readonly tabId: string,
    private readonly dir: string | undefined,
    private readonly memoryBudgetBytes: number,
    private readonly diskBudgetBytes: number,
  ) {}

  /**
   * A closed log read back from a recording file, so a session that ended before a restart can still be replayed.
   * Lines that do not parse (a write cut short by the exit) are skipped.
   * @param tabId - the tab the file belongs to.
   * @param file - the `.ndjson` path {@link TabLog} wrote.
   * @returns the log, or `undefined` when the file cannot be read.
   */
  static restore(tabId: string, file: string): TabLog | undefined {
    let text: string
    try { text = readFileSync(file, 'utf8') } catch { return undefined }
    const log = new TabLog(tabId, undefined, Number.MAX_SAFE_INTEGER, 0)
    for (const line of text.split('\n')) {
      if (line === '') continue
      try { log.events.push(JSON.parse(line) as RecordedEvent) } catch { /* a partial last line */ }
    }
    return log.events.length === 0 ? undefined : log
  }

  /**
   * Whether someone is watching this tab live: a pull is waiting now, or one came in the last few seconds.
   * The agent cursor only slows actions down for a viewer, so it moves at full speed when nobody looks.
   * @param now - the current time in milliseconds, for tests.
   * @returns `true` while a live view is open on the tab.
   */
  watched(now: number = Date.now()): boolean {
    return this.waiters.size > 0 || now - this.lastRead < WATCH_WINDOW_MS
  }

  /** Sequence number the next event will get. */
  get next(): number { return this.base + this.events.length }

  /**
   * Append events, trim the head to a full-snapshot boundary when over budget,
   * append to disk, and wake long-pollers.
   * @param batch - rrweb events in order.
   */
  push(batch: readonly RecordedEvent[]): void {
    if (batch.length === 0) return
    for (const event of batch) {
      this.events.push(event)
      this.bytes += 200 + (event.type === FULL_SNAPSHOT ? JSON.stringify(event.data).length : 300)
    }
    this.persist(batch)
    this.trim()
    for (const waiter of [...this.waiters]) waiter.wake()
  }

  /**
   * Add a harness annotation (an action label, a navigation) to the stream.
   * @param tag - annotation kind, for example `ta:action`.
   * @param payload - JSON-safe detail.
   */
  annotate(tag: string, payload: unknown): void {
    this.push([{ type: CUSTOM, timestamp: Date.now(), data: { tag, payload } }])
  }

  /**
   * Long-poll for events after `since`.
   * @param since - last sequence number the caller holds; 0 asks for a fresh start.
   * @param waitMs - how long to hold the request when nothing is new.
   * @param signal - cancels the wait.
   * @returns the events, the next cursor, and whether the client must reset its player.
   */
  async pull(since: number, waitMs: number, signal?: AbortSignal): Promise<ReplayPull> {
    this.lastRead = Date.now()
    if (since === this.next && waitMs > 0) {
      await new Promise<void>((resolve) => {
        const finish = (): void => { clearTimeout(timer); this.waiters.delete(waiter); signal?.removeEventListener('abort', finish); resolve() }
        const waiter: Waiter = { wake: finish }
        const timer = setTimeout(finish, waitMs)
        this.waiters.add(waiter)
        signal?.addEventListener('abort', finish, { once: true })
      })
    }
    let from = since
    let reset = false
    // A cursor beyond the log belongs to an earlier log of this tab (the browser reopened): start over from the latest snapshot.
    if (since <= 0 || since < this.base || since > this.next) {
      from = this.startOfLatestSnapshot()
      reset = true
    }
    const slice = this.events.slice(Math.max(0, from - this.base), Math.max(0, from - this.base) + 4000)
    return { tabId: this.tabId, events: slice, next: from + slice.length, reset }
  }

  /**
   * Every retained event, oldest first, for a replay from the start of what is kept.
   * @returns the events and a cursor that continues a live pull.
   */
  history(): ReplayPull {
    this.lastRead = Date.now()
    const events = this.events.slice(0, 60_000)
    return { tabId: this.tabId, events, next: this.base + events.length, reset: true }
  }

  /** Flush and close the disk file. */
  close(): void {
    this.file?.end()
    this.file = undefined
    for (const waiter of [...this.waiters]) waiter.wake()
  }

  private startOfLatestSnapshot(): number {
    for (let i = this.events.length - 1; i >= 0; i--) {
      if (this.events[i]?.type === FULL_SNAPSHOT) {
        const meta = i > 0 && this.events[i - 1]?.type === 4 ? i - 1 : i
        return this.base + meta
      }
    }
    return this.base
  }

  private trim(): void {
    if (this.bytes <= this.memoryBudgetBytes) return
    const keepFrom = this.startOfLatestSnapshot() - this.base
    if (keepFrom <= 0) return
    const dropped = this.events.splice(0, keepFrom)
    this.base += dropped.length
    this.bytes = this.events.reduce((sum, e) => sum + 200 + (e.type === FULL_SNAPSHOT ? JSON.stringify(e.data).length : 300), 0)
  }

  private persist(batch: readonly RecordedEvent[]): void {
    if (this.dir === undefined || this.fileBytes >= this.diskBudgetBytes) return
    try {
      if (this.file === undefined) {
        mkdirSync(this.dir, { recursive: true })
        this.file = createWriteStream(join(this.dir, `${this.tabId}.ndjson`), { flags: 'a' })
        this.file.on('error', () => { this.file = undefined; this.fileBytes = this.diskBudgetBytes })
      }
      for (const event of batch) {
        const line = `${JSON.stringify(event)}\n`
        this.fileBytes += line.length
        this.file.write(line)
      }
    } catch {
      this.fileBytes = this.diskBudgetBytes
    }
  }
}
