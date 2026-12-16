/**
 * Append-only timeline of workspace changes that no TraceAgent file tool made:
 * a shell command, another process, an external editor, or the user. The
 * timeline sits beside a session's journal turns and is deleted with them, but
 * it never changes a turn record, so a turn's undo eligibility is unaffected.
 * @module @eddym06/traceagent-workspace-change-journal/external
 */

import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isSafeJournalPath } from './journal.ts'

/** Record format version of one timeline line. */
export const EXTERNAL_TIMELINE_VERSION = 1

/** Directory name, under a session's journal directory, that holds the timeline. */
export const EXTERNAL_TIMELINE_DIRECTORY = 'external'

/** File name of the version 1 timeline; a successor format gets a new name. */
export const EXTERNAL_TIMELINE_FILE = 'changes-v1.jsonl'

/** Default cap on the records one session's timeline keeps. */
export const DEFAULT_MAX_EXTERNAL_RECORDS = 5000

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const HASH = /^[a-f0-9]{64}$/
const OWNER_DIR_MODE = 0o700
const OWNER_FILE_MODE = 0o600

/**
 * What the watcher concluded about one path. `changed` means the path exists
 * now but its earlier state was never indexed, so create versus modify is unknown.
 * `gap` is not a file change: it states an interval whose changes may be missing.
 */
export type ExternalChangeKind = 'created' | 'modified' | 'changed' | 'deleted' | 'type-changed' | 'gap'

/** Type of the path entry after the change (`lstat`, so a link is never followed). */
export type ExternalEntryType = 'file' | 'directory' | 'symlink' | 'other'

/**
 * What the agent was doing when the change was observed. The writer is never
 * identified: `idle` does not prove that no process the agent started was running.
 */
export type ExternalPhase = 'idle' | 'tool' | 'shell'

/** Why a hash is absent from a file record. */
export type ExternalHashSkip = 'too-large' | 'unreadable' | 'unstable' | 'excluded-extension'

/** Why the timeline cannot promise a complete list for an interval. */
export type ExternalGapReason =
  | 'watcher-overflow'
  | 'watcher-died'
  | 'watcher-failed'
  | 'root-unavailable'
  | 'watch-started'
  | 'index-incomplete'
  | 'reconcile-incomplete'
  | 'fanout-truncated'
  | 'timeline-full'

/** One timeline line. */
export interface ExternalChangeRecord {
  /** Record format version. */
  readonly v: 1
  /** Wall-clock time the change was observed, not when it happened. */
  readonly at: number
  /** What was concluded about `path`, or `gap` for an interval with incomplete coverage. */
  readonly kind: ExternalChangeKind
  /** Whether the record came from a live event or from a bounded verification walk. */
  readonly source: 'watch' | 'reconcile'
  /** Path relative to the workspace root with `/` separators; absent for a gap. */
  readonly path?: string
  /** Entry type after the change; absent for a deletion or a gap. */
  readonly entry?: ExternalEntryType
  /** SHA-256 of the content before, when the tracker had hashed it earlier. */
  readonly beforeHash?: string
  /** SHA-256 of the content after, when it was read within the size cap. */
  readonly afterHash?: string
  /** Byte size after the change. */
  readonly size?: number
  /** Why `afterHash` is absent although the path is a file. */
  readonly hashSkipped?: ExternalHashSkip
  /** What the agent was doing when the change was observed. */
  readonly phase: ExternalPhase
  /** Open in-place turn when the change was observed. */
  readonly turn?: number
  /** Names of the shell or untracked tools running when the change was observed. */
  readonly tools?: readonly string[]
  /** Reason of a `gap` record. */
  readonly gap?: ExternalGapReason
  /** For a `gap`: whether a verification walk then recovered the missing changes. */
  readonly reconciled?: boolean
}

/** Result of one append. */
export interface ExternalAppendResult {
  /** Records stored. */
  readonly written: number
  /** Records refused because the session's timeline is full. */
  readonly dropped: number
}

/** Result of reading a session's timeline. */
export interface ExternalTimelineRead {
  /** Valid records in file order. */
  readonly records: readonly ExternalChangeRecord[]
  /** Lines skipped because they were torn, unparsable, or malformed. */
  readonly malformed: number
}

/** Filesystem calls the timeline performs; substituting them reaches backend failures in tests. */
export interface ExternalTimelineFiles {
  /** Create a directory, including missing parents. */
  readonly mkdir: typeof mkdir
  /** Read a whole file. */
  readonly readFile: typeof readFile
  /** Append to a file, creating it when absent. */
  readonly appendFile: typeof appendFile
}

/** Construction options for {@link createExternalTimeline}. */
export interface ExternalTimelineConfig {
  /** Change journal root; the timeline of session `s` lives under `<root>/s/external`. */
  readonly root: string
  /** Most records one session keeps (default {@link DEFAULT_MAX_EXTERNAL_RECORDS}). */
  readonly maxRecordsPerSession?: number
  /** Filesystem calls; omission uses the host filesystem. */
  readonly files?: ExternalTimelineFiles
}

/** Durable, append-only record of changes the file tools did not make. */
export interface ExternalTimeline {
  /** Absolute change journal root the timeline lives under. */
  readonly root: string
  /**
   * Append records for one session. When the cap is reached the timeline keeps a
   * final `timeline-full` gap record and refuses the rest, so the loss is stated.
   * @param sessionId - stable session identifier.
   * @param records - records in observation order.
   * @returns how many were stored and how many were refused.
   * @throws when the filesystem rejects the append; callers decide whether that is fatal.
   */
  append(sessionId: string, records: readonly ExternalChangeRecord[]): Promise<ExternalAppendResult>
  /**
   * Read a session's timeline. A torn trailing line from a crashed append is skipped.
   * @param sessionId - stable session identifier.
   * @returns the valid records and the count of skipped lines; empty when no file exists.
   */
  read(sessionId: string): Promise<ExternalTimelineRead>
}

/**
 * Validate one record read from disk or about to be written.
 * @param value - value to check.
 * @returns whether the value is an external change record.
 */
export function isExternalChangeRecord(value: unknown): value is ExternalChangeRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (record.v !== EXTERNAL_TIMELINE_VERSION) return false
  if (typeof record.at !== 'number' || !Number.isFinite(record.at)) return false
  if (!['created', 'modified', 'changed', 'deleted', 'type-changed', 'gap'].includes(record.kind as string)) return false
  if (record.source !== 'watch' && record.source !== 'reconcile') return false
  if (!['idle', 'tool', 'shell'].includes(record.phase as string)) return false
  if (record.kind === 'gap') {
    if (record.path !== undefined) return false
    if (typeof record.gap !== 'string') return false
  } else if (typeof record.path !== 'string' || !isSafeJournalPath(record.path)) {
    return false
  }
  for (const field of ['beforeHash', 'afterHash'] as const) {
    const hash = record[field]
    if (hash !== undefined && (typeof hash !== 'string' || !HASH.test(hash))) return false
  }
  if (record.size !== undefined && (typeof record.size !== 'number' || !Number.isFinite(record.size) || record.size < 0)) return false
  if (record.turn !== undefined && (typeof record.turn !== 'number' || !Number.isSafeInteger(record.turn) || record.turn < 1)) return false
  if (record.tools !== undefined && (!Array.isArray(record.tools) || !record.tools.every(tool => typeof tool === 'string'))) return false
  return true
}

/** Parse one line; `undefined` for a blank line, `null` for a malformed one. */
function parseLine(line: string): ExternalChangeRecord | undefined | null {
  if (line.trim() === '') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    // A torn trailing line from a crashed append; the next batch starts on a fresh line.
    return null
  }
  return isExternalChangeRecord(parsed) ? parsed : null
}

/**
 * Open the external change timeline. Nothing is created until the first append,
 * so a deployment that never records a change leaves no directory behind.
 * @param config - journal root and cap.
 * @returns the timeline.
 * @throws when the cap is not a positive integer.
 */
export function createExternalTimeline(config: ExternalTimelineConfig): ExternalTimeline {
  const root = resolve(config.root)
  const max = config.maxRecordsPerSession ?? DEFAULT_MAX_EXTERNAL_RECORDS
  if (!Number.isInteger(max) || max < 2) throw new Error('external timeline maxRecordsPerSession must be an integer of at least 2')
  const files = config.files ?? { mkdir, readFile, appendFile }
  const counts = new Map<string, number>()
  const tails = new Map<string, Promise<unknown>>()

  const directory = (sessionId: string): string => {
    if (!SESSION_ID.test(sessionId)) throw new Error(`invalid external timeline session id: ${JSON.stringify(sessionId)}`)
    return join(root, sessionId, EXTERNAL_TIMELINE_DIRECTORY)
  }

  async function read(sessionId: string): Promise<ExternalTimelineRead> {
    const file = join(directory(sessionId), EXTERNAL_TIMELINE_FILE)
    let text: string
    try {
      text = await files.readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { records: [], malformed: 0 }
      throw error
    }
    const records: ExternalChangeRecord[] = []
    let malformed = 0
    for (const line of text.split('\n')) {
      const parsed = parseLine(line)
      if (parsed === undefined) continue
      if (parsed === null) malformed += 1
      else records.push(parsed)
    }
    return { records, malformed }
  }

  async function appendNow(sessionId: string, records: readonly ExternalChangeRecord[]): Promise<ExternalAppendResult> {
    const dir = directory(sessionId)
    const valid = records.filter(isExternalChangeRecord)
    if (valid.length === 0) return { written: 0, dropped: records.length }
    let count = counts.get(sessionId)
    if (count === undefined) {
      count = (await read(sessionId)).records.length
      counts.set(sessionId, count)
    }
    const room = max - count
    if (room <= 0) return { written: 0, dropped: records.length }
    let batch = valid
    if (valid.length > room) {
      // The last slot states the loss: a full timeline is never silent.
      const first = valid[0] as ExternalChangeRecord
      batch = [...valid.slice(0, room - 1), {
        v: EXTERNAL_TIMELINE_VERSION, at: first.at, kind: 'gap', source: first.source, phase: first.phase,
        gap: 'timeline-full', reconciled: false,
      }]
    }
    await files.mkdir(dir, { recursive: true, mode: OWNER_DIR_MODE })
    // The leading newline isolates this batch from a torn tail left by a crashed append.
    const text = `\n${batch.map(record => JSON.stringify(record)).join('\n')}\n`
    await files.appendFile(join(dir, EXTERNAL_TIMELINE_FILE), text, { mode: OWNER_FILE_MODE })
    counts.set(sessionId, count + batch.length)
    return { written: batch.length, dropped: records.length - batch.length }
  }

  return {
    root,
    append(sessionId, records) {
      // Appends for one session run in order; the tail never rejects, so a failed append cannot poison the next.
      const previous = tails.get(sessionId) ?? Promise.resolve()
      const run = previous.then(() => appendNow(sessionId, records))
      tails.set(sessionId, run.then(() => undefined, () => undefined))
      return run
    },
    read,
  }
}
