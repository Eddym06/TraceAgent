/**
 * Storage for the per-turn workspace change journal: content-addressed prior
 * bytes, one atomic JSON record per turn, per-path capture serialization, and
 * explicit limits that make a turn non-undoable instead of failing a mutation.
 * @module @eddym06/traceagent-workspace-change-journal/journal
 */

import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  CHANGE_JOURNAL_AFTER_READ_FAILED,
  CHANGE_JOURNAL_AFTER_UNREADABLE,
  CHANGE_JOURNAL_CORRUPT,
  CHANGE_JOURNAL_INTERRUPTED,
  CHANGE_JOURNAL_LIMIT,
  MAX_UNTRACKED_TOOLS_PER_TURN,
  resolveChangeJournalLimits,
  type CaptureResult,
  type ChangeJournal,
  type ChangeJournalConfig,
  type ChangeJournalFileOperations,
  type ChangeJournalTurn,
  type JournalEntry,
  type JournalRestorationEntry,
  type JournalRestorationRecord,
  type JournalTurnRecord,
  type JournalUndoneMarker,
  type PriorFileState,
  type ResolvedChangeJournalLimits,
  type SealOptions,
} from './types.ts'

const OWNER_DIR_MODE = 0o700
const OWNER_FILE_MODE = 0o600
const TEMP_SUFFIX = '.tmp'
const ABANDONED_TEMP_MS = 60 * 60 * 1000
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const TURN_FILE = /^(\d+)\.json$/
const RESTORATION_FILE = /^((?:undo|redo)-\d+-\d+)\.json$/
const HASH = /^[a-f0-9]{64}$/

/** Host filesystem calls, used when {@link ChangeJournalConfig} supplies no substitution. */
export const HOST_JOURNAL_FILES: ChangeJournalFileOperations = {
  mkdir, readFile, readdir, rename, rm, stat, unlink, writeFile,
}

/** SHA-256 hex digest of stored bytes. */
function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Whether one path component is safe on its own: a resolver must not read it as
 * a parent, an absolute root, or a drive-relative prefix (`D:name` on Windows).
 * @param part - one `/`-separated component.
 * @returns true when the component names a normal directory or file entry.
 */
function isSafeComponent(part: string): boolean {
  return part !== '' && part !== '.' && part !== '..' && !/[/\\]/.test(part) && !/^[A-Za-z]:/.test(part)
}

/**
 * Whether a path stays inside the turn's logical root once split into components.
 * @param path - journal-relative path.
 * @returns true when every component is an ordinary name.
 */
export function isSafeJournalPath(path: string): boolean {
  if (path.length === 0 || path.includes('\0') || path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false
  return path.split('/').every(isSafeComponent)
}

/**
 * Normalize a workspace-relative path to the journal spelling: `/` separators
 * and no empty, `.` or `..` component.
 * @param path - path supplied by the filesystem listener.
 * @returns the normalized relative path.
 * @throws when the path is absolute, escapes through `..`, or contains an empty component.
 */
export function normalizeJournalPath(path: string): string {
  const normalized = path.replaceAll('\\', '/')
  if (!isSafeJournalPath(normalized)) throw new Error(`invalid change journal path: ${JSON.stringify(path)}`)
  return normalized
}

/** Validate an opaque session id before it becomes a directory name. */
function assertSessionId(sessionId: string): string {
  if (!SESSION_ID.test(sessionId)) throw new Error(`invalid change journal session id: ${JSON.stringify(sessionId)}`)
  return sessionId
}

/** Validate a one-based turn index. */
function assertTurn(turn: number): void {
  if (!Number.isSafeInteger(turn) || turn < 1) throw new Error(`change journal turn must be a positive integer, got ${turn}`)
}

/** Atomically replace one JSON file. */
async function writeJsonAtomic(files: ChangeJournalFileOperations, path: string, value: unknown): Promise<void> {
  await files.mkdir(dirname(path), { recursive: true, mode: OWNER_DIR_MODE })
  const temporary = `${path}.${randomUUID()}${TEMP_SUFFIX}`
  try {
    await files.writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: OWNER_FILE_MODE })
    await files.rename(temporary, path)
  } finally {
    await files.rm(temporary, { force: true })
  }
}

/** Whether an unknown value is a well-formed restoration entry. */
function isRestorationEntry(value: unknown): value is JournalRestorationEntry {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Partial<JournalRestorationEntry>
  if (typeof entry.path !== 'string' || !isSafeJournalPath(entry.path)) return false
  return entry.afterHash === null || (typeof entry.afterHash === 'string' && HASH.test(entry.afterHash))
}

/** Parse one restoration file, rejecting records that cannot describe this session's timeline. */
function parseRestoration(value: unknown, sessionId: string): JournalRestorationRecord | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Partial<JournalRestorationRecord>
  if (record.version !== 1 || record.sessionId !== sessionId) return undefined
  if (typeof record.id !== 'string' || !/^(?:undo|redo)-\d+-\d+$/.test(record.id)) return undefined
  if (typeof record.root !== 'string' || record.root.length === 0) return undefined
  if (typeof record.at !== 'number' || !Number.isFinite(record.at)) return undefined
  if (typeof record.ofTurn !== 'number' || !Number.isSafeInteger(record.ofTurn) || record.ofTurn < 1) return undefined
  if (record.kind !== 'undo' && record.kind !== 'redo') return undefined
  if (record.mode !== 'all' && record.mode !== 'partial') return undefined
  if (!Array.isArray(record.entries) || !record.entries.every(isRestorationEntry)) return undefined
  return {
    version: 1,
    id: record.id,
    sessionId,
    root: record.root,
    at: record.at,
    ofTurn: record.ofTurn,
    kind: record.kind,
    mode: record.mode,
    entries: record.entries.map(entry => ({ path: entry.path, afterHash: entry.afterHash })),
  }
}

/** Whether an unknown value is a well-formed journal entry. */
function isJournalEntry(value: unknown): value is JournalEntry {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Partial<JournalEntry>
  if (typeof entry.path !== 'string' || !isSafeJournalPath(entry.path)) return false
  const origin: unknown = (value as Record<string, unknown>).origin
  if (origin !== undefined && origin !== 'shell-comparison') return false
  if (typeof entry.existedBefore !== 'boolean' || typeof entry.size !== 'number' || !Number.isFinite(entry.size) || entry.size < 0) return false
  if (entry.beforeHash !== undefined && (typeof entry.beforeHash !== 'string' || !HASH.test(entry.beforeHash))) return false
  if (entry.afterHash !== undefined && (typeof entry.afterHash !== 'string' || !HASH.test(entry.afterHash))) return false
  return entry.mode === undefined || typeof entry.mode === 'number'
}

/** Whether an unknown value is a well-formed undo marker. */
function isUndoneMarker(value: unknown): value is JournalUndoneMarker {
  if (typeof value !== 'object' || value === null) return false
  const marker = value as Partial<JournalUndoneMarker>
  if (typeof marker.at !== 'number' || !Number.isFinite(marker.at)) return false
  if (marker.mode !== 'all' && marker.mode !== 'partial') return false
  if (marker.restorationId !== undefined && !/^(?:undo|redo)-\d+-\d+$/.test(marker.restorationId)) return false
  return marker.conflicts === undefined
    || (Array.isArray(marker.conflicts) && marker.conflicts.every(path => typeof path === 'string' && isSafeJournalPath(path)))
}

/** Whether a record is a well-formed restoration before it is written. */
function isRestorationRecord(record: JournalRestorationRecord): boolean {
  return parseRestoration(record, record.sessionId) !== undefined
}

/** Parse one turn file, rejecting records that cannot describe this session's turn. */
function parseTurnRecord(value: unknown, sessionId: string, turn: number): JournalTurnRecord | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Partial<JournalTurnRecord>
  if (record.version !== 1 || record.sessionId !== sessionId || record.turn !== turn) return undefined
  if (typeof record.root !== 'string' || record.root.length === 0) return undefined
  if (typeof record.startedAt !== 'number' || typeof record.sealed !== 'boolean') return undefined
  if (!Array.isArray(record.limits) || !record.limits.every(limit => typeof limit === 'string')) return undefined
  if (!Array.isArray(record.entries) || !record.entries.every(isJournalEntry)) return undefined
  if (record.sealedAt !== undefined && typeof record.sealedAt !== 'number') return undefined
  if (record.untrackedTools !== undefined
    && (!Array.isArray(record.untrackedTools) || !record.untrackedTools.every(name => typeof name === 'string'))) {
    return undefined
  }
  if (record.coverage !== undefined
    && (!Array.isArray(record.coverage) || !record.coverage.every(reason => typeof reason === 'string'))) {
    return undefined
  }
  if (record.undone !== undefined && !isUndoneMarker(record.undone)) return undefined
  return {
    version: 1,
    sessionId,
    root: record.root,
    turn,
    startedAt: record.startedAt,
    ...record.sealedAt === undefined ? {} : { sealedAt: record.sealedAt },
    sealed: record.sealed,
    limits: [...record.limits],
    entries: record.entries.map(entry => ({ ...entry })),
    ...record.untrackedTools === undefined ? {} : { untrackedTools: [...record.untrackedTools] },
    ...record.coverage === undefined ? {} : { coverage: [...record.coverage] },
    ...record.undone === undefined ? {} : {
      undone: { ...record.undone, ...record.undone.conflicts === undefined ? {} : { conflicts: [...record.undone.conflicts] } },
    },
  }
}

/** Marker returned when a turn file cannot be trusted. */
function corruptRecord(sessionId: string, turn: number): JournalTurnRecord {
  return {
    version: 1,
    sessionId,
    root: '',
    turn,
    startedAt: 0,
    sealed: false,
    limits: [CHANGE_JOURNAL_CORRUPT],
    entries: [],
  }
}

/**
 * Remove temporary files left by a process that died mid-write. A temporary
 * file newer than the cutoff may belong to a concurrent writer, so it stays.
 */
async function purgeTemporaryFiles(files: ChangeJournalFileOperations, root: string, now: number): Promise<void> {
  const sessions = await files.readdir(root, { withFileTypes: true })
  for (const session of sessions) {
    if (!session.isDirectory()) continue
    for (const directory of ['turns', 'blobs', 'restorations']) {
      const directoryPath = join(root, session.name, directory)
      let entries
      try {
        entries = await files.readdir(directoryPath, { withFileTypes: true })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw error
      }
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(TEMP_SUFFIX)) continue
        const path = join(directoryPath, entry.name)
        let info
        try {
          info = await files.stat(path)
        } catch {
          /* v8 ignore next -- removeSession can delete a listed temporary file before this stat. */
          continue
        }
        if (now - info.mtimeMs >= ABANDONED_TEMP_MS) await files.unlink(path)
      }
    }
  }
}

/**
 * Sweep abandoned temporary files, tolerating a root the first turn has not created yet.
 * @param files - filesystem calls.
 * @param root - journal root.
 * @param now - current wall-clock time.
 */
async function purgeTemporaryFilesIfPresent(
  files: ChangeJournalFileOperations,
  root: string,
  now: number,
): Promise<void> {
  try {
    await purgeTemporaryFiles(files, root, now)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
}

/**
 * A turn cannot be marked undone because its record is missing, corrupt, still
 * open, or already consumed by an earlier undo.
 */
export class JournalUndoneError extends Error {
  /**
   * @param sessionId - session that owns the turn.
   * @param turn - one-based turn index.
   * @param reason - why the record cannot be marked.
   */
  constructor(
    readonly sessionId: string,
    readonly turn: number,
    readonly reason: 'missing' | 'corrupt' | 'open' | 'already-undone',
  ) {
    super(`change journal turn ${turn} for ${sessionId} cannot be marked undone: ${reason}`)
    this.name = 'JournalUndoneError'
  }
}

/** One open turn, layered over a {@link FileChangeJournal}. */
class ChangeJournalTurnHandle implements ChangeJournalTurn {
  readonly sessionId: string
  readonly turn: number
  readonly root: string
  private readonly journal: FileChangeJournal
  private readonly startedAt: number
  private readonly entries: Map<string, JournalEntry>
  private readonly limits: string[]
  private readonly untrackedTools: string[]
  private readonly coverage: string[]
  private readonly inFlight = new Map<string, Promise<CaptureResult>>()
  private persistTail: Promise<void> = Promise.resolve()
  private sealed: boolean
  private sealedAt: number | undefined
  private sealing = false
  private sealInFlight: Promise<JournalTurnRecord> | undefined

  constructor(journal: FileChangeJournal, record: JournalTurnRecord) {
    this.journal = journal
    this.sessionId = record.sessionId
    this.turn = record.turn
    this.root = record.root
    this.startedAt = record.startedAt
    this.entries = new Map(record.entries.map(entry => [entry.path, entry]))
    this.limits = [...record.limits]
    this.untrackedTools = [...record.untrackedTools ?? []]
    this.coverage = [...record.coverage ?? []]
    this.sealed = record.sealed
    this.sealedAt = record.sealedAt
  }

  get limited(): boolean {
    return this.limits.length > 0
  }

  async capture(path: string, prior: PriorFileState | (() => Promise<PriorFileState>), options?: { origin?: 'shell-comparison' }): Promise<CaptureResult> {
    if (this.sealed) throw new Error(`change journal turn ${this.turn} is sealed`)
    if (this.sealing) throw new Error(`change journal turn ${this.turn} is sealing`)
    const normalized = normalizeJournalPath(path)
    // The first capture owns the path: a parallel or repeated capture records nothing and never reads.
    if (this.entries.has(normalized) || this.inFlight.has(normalized)) return { recorded: false }
    const task = this.record(normalized, prior, options?.origin)
    this.inFlight.set(normalized, task)
    try {
      return await task
    } finally {
      this.inFlight.delete(normalized)
    }
  }

  async noteUntracked(name: string): Promise<void> {
    // The cap keeps one busy turn from growing its record without bound.
    if (this.untrackedTools.includes(name) || this.untrackedTools.length >= MAX_UNTRACKED_TOOLS_PER_TURN) return
    this.untrackedTools.push(name)
    await this.persist()
  }

  async seal(options?: SealOptions): Promise<JournalTurnRecord> {
    if (this.sealed) return this.snapshot()
    if (this.sealInFlight !== undefined) return this.sealInFlight
    const task = this.finishSeal(options)
    this.sealInFlight = task
    try {
      return await task
    } finally {
      this.sealInFlight = undefined
    }
  }

  private async record(path: string, prior: PriorFileState | (() => Promise<PriorFileState>), origin?: 'shell-comparison'): Promise<CaptureResult> {
    if (this.entries.size >= this.journal.limits.maxFilesPerTurn) {
      this.addLimit(CHANGE_JOURNAL_LIMIT)
      await this.persist()
      return { recorded: false }
    }
    const state = typeof prior === 'function' ? await prior() : prior
    this.entries.set(path, { ...await this.entryFor(path, state), ...origin === undefined ? {} : { origin } })
    await this.persist()
    return { recorded: true }
  }

  private async entryFor(path: string, state: PriorFileState): Promise<JournalEntry> {
    if (state.kind === 'absent') return { path, existedBefore: false, size: 0 }
    if (state.kind === 'too-large') {
      this.addLimit(CHANGE_JOURNAL_LIMIT)
      return { path, existedBefore: true, size: state.size }
    }
    if (state.bytes.byteLength > this.journal.limits.maxFileBytes) {
      this.addLimit(CHANGE_JOURNAL_LIMIT)
      return { path, existedBefore: true, size: state.bytes.byteLength }
    }
    const beforeHash = sha256(state.bytes)
    if (!await this.journal.reserveBytes(this.sessionId, state.bytes.byteLength)) {
      this.addLimit(CHANGE_JOURNAL_LIMIT)
      return { path, existedBefore: true, size: state.bytes.byteLength }
    }
    await this.journal.writeBlob(this.sessionId, beforeHash, state.bytes)
    return {
      path,
      existedBefore: true,
      beforeHash,
      ...state.mode === undefined ? {} : { mode: state.mode },
      size: state.bytes.byteLength,
    }
  }

  private async finishSeal(options: SealOptions | undefined): Promise<JournalTurnRecord> {
    this.sealing = true
    try {
      for (const entry of this.entries.values()) {
        // A prior capture that already hit a limit has no usable basis; reading after state cannot repair it.
        if (entry.existedBefore && entry.beforeHash === undefined) continue
        if (options?.read === undefined) {
          this.addLimit(CHANGE_JOURNAL_AFTER_UNREADABLE)
          break
        }
        let state: PriorFileState
        try {
          state = await options.read(entry.path)
        } catch {
          this.addLimit(CHANGE_JOURNAL_AFTER_READ_FAILED)
          continue
        }
        if (state.kind === 'too-large' || (state.kind === 'file' && state.bytes.byteLength > this.journal.limits.maxFileBytes)) {
          this.addLimit(CHANGE_JOURNAL_LIMIT)
          continue
        }
        if (state.kind === 'absent') continue
        this.entries.set(entry.path, { ...entry, afterHash: sha256(state.bytes) })
      }
      for (const reason of options?.coverage ?? []) {
        if (!this.coverage.includes(reason)) this.coverage.push(reason)
      }
      this.sealed = true
      this.sealedAt = this.journal.now()
      await this.persist()
      return this.snapshot()
    } finally {
      this.sealing = false
    }
  }

  private addLimit(limit: string): void {
    if (!this.limits.includes(limit)) this.limits.push(limit)
  }

  private snapshot(): JournalTurnRecord {
    return {
      version: 1,
      sessionId: this.sessionId,
      root: this.root,
      turn: this.turn,
      startedAt: this.startedAt,
      ...this.sealedAt === undefined ? {} : { sealedAt: this.sealedAt },
      sealed: this.sealed,
      limits: [...this.limits],
      entries: [...this.entries.values()],
      ...this.untrackedTools.length === 0 ? {} : { untrackedTools: [...this.untrackedTools] },
      ...this.coverage.length === 0 ? {} : { coverage: [...this.coverage] },
    }
  }

  /** Serialize record writes so two captures cannot publish out of order. */
  private persist(): Promise<void> {
    const run = this.persistTail.then(() => this.journal.writeRecord(this.snapshot()))
    this.persistTail = run.catch(() => {})
    return run
  }
}

/** Filesystem-backed journal. Construct through {@link createChangeJournal}. */
class FileChangeJournal implements ChangeJournal {
  readonly root: string
  readonly limits: ResolvedChangeJournalLimits
  readonly now: () => number
  private readonly files: ChangeJournalFileOperations
  private readonly usage = new Map<string, number>()
  private readonly loading = new Map<string, Promise<number>>()

  constructor(files: ChangeJournalFileOperations, root: string, limits: ResolvedChangeJournalLimits, now: () => number) {
    this.files = files
    this.root = root
    this.limits = limits
    this.now = now
  }

  async begin(sessionId: string, turn: number, logicalRoot: string): Promise<ChangeJournalTurn> {
    const session = assertSessionId(sessionId)
    assertTurn(turn)
    const root = resolve(logicalRoot)
    const loaded = await this.load(session, turn)
    if (loaded === 'corrupt') throw new Error(`change journal turn ${turn} for ${session} is corrupt`)
    if (loaded !== 'missing') {
      if (loaded.sealed) throw new Error(`change journal turn ${turn} for ${session} is already sealed`)
      if (loaded.root !== root) throw new Error(`change journal turn ${turn} for ${session} belongs to a different workspace root`)
      return new ChangeJournalTurnHandle(this, loaded)
    }
    const record: JournalTurnRecord = {
      version: 1,
      sessionId: session,
      root,
      turn,
      startedAt: this.now(),
      sealed: false,
      limits: [],
      entries: [],
    }
    await this.writeRecord(record)
    return new ChangeJournalTurnHandle(this, record)
  }

  async list(sessionId: string): Promise<readonly JournalTurnRecord[]> {
    const session = assertSessionId(sessionId)
    let entries
    try {
      entries = await this.files.readdir(this.turnsDirectory(session), { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const turns = entries
      .filter(entry => entry.isFile() && TURN_FILE.test(entry.name))
      .map(entry => Number(TURN_FILE.exec(entry.name)?.[1]))
      .sort((a, b) => a - b)
    const records: JournalTurnRecord[] = []
    for (const turn of turns) {
      const loaded = await this.load(session, turn)
      /* v8 ignore next -- removeSession can delete a listed turn before this read; skipping it is the same answer as an absent turn. */
      if (loaded === 'missing') continue
      records.push(loaded === 'corrupt' ? corruptRecord(session, turn) : loaded)
    }
    return records
  }

  async read(sessionId: string, turn: number): Promise<JournalTurnRecord | undefined> {
    const session = assertSessionId(sessionId)
    assertTurn(turn)
    const loaded = await this.load(session, turn)
    if (loaded === 'missing') return undefined
    return loaded === 'corrupt' ? corruptRecord(session, turn) : loaded
  }

  async readBlob(sessionId: string, hash: string): Promise<Uint8Array | undefined> {
    const session = assertSessionId(sessionId)
    if (!HASH.test(hash)) throw new Error(`invalid change journal blob hash: ${JSON.stringify(hash)}`)
    try {
      return new Uint8Array(await this.files.readFile(this.blobFile(session, hash)))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }

  async removeSession(sessionId: string): Promise<void> {
    const session = assertSessionId(sessionId)
    await this.files.rm(this.sessionDirectory(session), { recursive: true, force: true })
    this.usage.delete(session)
    this.loading.delete(session)
  }

  /**
   * Append one restoration to the session timeline.
   *
   * Recording the same id twice with the same content is a no-op, so a retry
   * after a crash between the restore and the undo marker cannot duplicate it.
   * @param record - the restoration to keep.
   * @returns the stored record, which is the existing one when the id repeats.
   */
  async recordRestoration(record: JournalRestorationRecord): Promise<JournalRestorationRecord> {
    const session = assertSessionId(record.sessionId)
    if (!isRestorationRecord(record)) throw new Error(`invalid change journal restoration ${JSON.stringify(record.id)}`)
    const existing = await this.readRestoration(session, record.id)
    // Recording is the last durable step of an undo, so a retry after a crash
    // between it and the undo marker must reproduce the same record, not a second one.
    if (existing !== undefined) return existing
    await writeJsonAtomic(this.files, this.restorationFile(session, record.id), record)
    return record
  }

  async restorations(sessionId: string): Promise<readonly JournalRestorationRecord[]> {
    const session = assertSessionId(sessionId)
    let entries
    try {
      entries = await this.files.readdir(this.restorationsDirectory(session), { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const records: JournalRestorationRecord[] = []
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const id = RESTORATION_FILE.exec(entry.name)?.[1]
      if (id === undefined) continue
      const parsed = await this.readRestoration(session, id)
      // A listed restoration can vanish before this read; skipping it is the
      // same answer as an absent one.
      /* v8 ignore next -- see above */
      if (parsed === undefined) continue
      records.push(parsed)
    }
    return records.sort((left, right) => left.at - right.at
      || left.id.localeCompare(right.id, 'en'))
  }

  async markRedone(sessionId: string, turn: number): Promise<JournalTurnRecord> {
    const session = assertSessionId(sessionId)
    assertTurn(turn)
    const loaded = await this.load(session, turn)
    if (loaded === 'missing') throw new JournalUndoneError(session, turn, 'missing')
    if (loaded === 'corrupt') throw new JournalUndoneError(session, turn, 'corrupt')
    const { undone: _cleared, ...rest } = loaded
    await this.writeRecord(rest)
    return rest
  }

  async sweepInterrupted(): Promise<number> {
    let sessions
    try {
      sessions = await this.files.readdir(this.root, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0
      throw error
    }
    let marked = 0
    for (const session of sessions) {
      if (!session.isDirectory() || !SESSION_ID.test(session.name)) continue
      for (const record of await this.list(session.name)) {
        // A corrupt record cannot describe a turn; a sealed one finished normally.
        if (record.limits.includes(CHANGE_JOURNAL_CORRUPT)) continue
        if (record.sealed || record.limits.includes(CHANGE_JOURNAL_INTERRUPTED)) continue
        await this.writeRecord({ ...record, limits: [...record.limits, CHANGE_JOURNAL_INTERRUPTED] })
        marked += 1
      }
    }
    return marked
  }

  async storeBlob(sessionId: string, bytes: Uint8Array): Promise<string> {
    const session = assertSessionId(sessionId)
    const hash = sha256(bytes)
    // Undo rollback data is transient and must be stored even at the session cap:
    // failing here would leave a restore with no way back.
    await this.writeBlob(session, hash, bytes)
    return hash
  }

  async markUndone(
    sessionId: string,
    turn: number,
    marker: JournalUndoneMarker,
    options: { readonly replace?: boolean } = {},
  ): Promise<JournalTurnRecord> {
    const session = assertSessionId(sessionId)
    assertTurn(turn)
    if (!isUndoneMarker(marker)) throw new Error(`invalid change journal undo marker for turn ${turn}`)
    const loaded = await this.load(session, turn)
    if (loaded === 'missing') throw new JournalUndoneError(session, turn, 'missing')
    if (loaded === 'corrupt') throw new JournalUndoneError(session, turn, 'corrupt')
    // An interrupted turn never seals: its dead process left it that way, so an
    // undo that restored it may still consume it.
    if (!loaded.sealed && !loaded.limits.includes(CHANGE_JOURNAL_INTERRUPTED)) {
      throw new JournalUndoneError(session, turn, 'open')
    }
    if (loaded.undone !== undefined && options.replace !== true) throw new JournalUndoneError(session, turn, 'already-undone')
    const record: JournalTurnRecord = {
      ...loaded,
      undone: { ...marker, ...marker.conflicts === undefined ? {} : { conflicts: [...marker.conflicts] } },
    }
    await this.writeRecord(record)
    return record
  }

  /** Store one blob once; an existing file with the same digest is reused. */
  async writeBlob(sessionId: string, hash: string, bytes: Uint8Array): Promise<void> {
    const filename = this.blobFile(sessionId, hash)
    try {
      const existing = await this.files.readFile(filename)
      if (sha256(existing) === hash) return
      await this.files.rm(filename, { force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await this.files.mkdir(dirname(filename), { recursive: true, mode: OWNER_DIR_MODE })
    const temporary = `${filename}.${randomUUID()}${TEMP_SUFFIX}`
    try {
      await this.files.writeFile(temporary, bytes, { flag: 'wx', mode: OWNER_FILE_MODE })
      await this.files.rename(temporary, filename)
    } catch (error) {
      // Two captures may store the same content concurrently; the loser of the
      // rename race only has to confirm the winner published the same digest.
      if (!await this.blobMatches(filename, hash)) throw error
    } finally {
      await this.files.rm(temporary, { force: true })
    }
  }

  /** Whether a stored blob already holds the bytes of one digest. */
  private async blobMatches(filename: string, hash: string): Promise<boolean> {
    try {
      return sha256(await this.files.readFile(filename)) === hash
    } catch {
      /* v8 ignore next -- the competing writer removed the blob between the rename and this read. */
      return false
    }
  }

  /** Reserve session storage for one blob, or report that the cap is reached. */
  async reserveBytes(sessionId: string, bytes: number): Promise<boolean> {
    const used = await this.storedBytes(sessionId)
    if (used + bytes > this.limits.maxBytesPerSession) return false
    this.usage.set(sessionId, used + bytes)
    return true
  }

  /** Atomically publish one turn record. */
  async writeRecord(record: JournalTurnRecord): Promise<void> {
    await writeJsonAtomic(this.files, this.turnFile(record.sessionId, record.turn), record)
  }

  private async storedBytes(sessionId: string): Promise<number> {
    const cached = this.usage.get(sessionId)
    if (cached !== undefined) return cached
    let pending = this.loading.get(sessionId)
    if (pending === undefined) {
      pending = this.sumStoredBytes(sessionId)
      this.loading.set(sessionId, pending)
    }
    const total = await pending
    this.loading.delete(sessionId)
    const used = Math.max(this.usage.get(sessionId) ?? 0, total)
    this.usage.set(sessionId, used)
    return used
  }

  private async sumStoredBytes(sessionId: string): Promise<number> {
    let total = 0
    for (const record of await this.list(sessionId)) {
      for (const entry of record.entries) {
        if (entry.beforeHash !== undefined) total += entry.size
      }
    }
    return total
  }

  /** Read one restoration file, or `undefined` when it is absent or unreadable. */
  private async readRestoration(sessionId: string, id: string): Promise<JournalRestorationRecord | undefined> {
    let text: string
    try {
      text = await this.files.readFile(this.restorationFile(sessionId, id), 'utf8')
    } catch {
      /* An unreadable restoration is not a timeline entry; the turn beside it still names the state. */
      return undefined
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return undefined
    }
    const record = parseRestoration(parsed, sessionId)
    return record !== undefined && record.id === id ? record : undefined
  }

  /** Read one turn file without ever throwing for unreadable or malformed content. */
  private async load(sessionId: string, turn: number): Promise<JournalTurnRecord | 'missing' | 'corrupt'> {
    let text: string
    try {
      text = await this.files.readFile(this.turnFile(sessionId, turn), 'utf8')
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'corrupt'
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return 'corrupt'
    }
    return parseTurnRecord(parsed, sessionId, turn) ?? 'corrupt'
  }

  private sessionDirectory(sessionId: string): string {
    return join(this.root, sessionId)
  }

  private turnsDirectory(sessionId: string): string {
    return join(this.sessionDirectory(sessionId), 'turns')
  }

  private turnFile(sessionId: string, turn: number): string {
    return join(this.turnsDirectory(sessionId), `${turn}.json`)
  }

  private blobFile(sessionId: string, hash: string): string {
    return join(this.sessionDirectory(sessionId), 'blobs', hash)
  }

  private restorationsDirectory(sessionId: string): string {
    return join(this.sessionDirectory(sessionId), 'restorations')
  }

  private restorationFile(sessionId: string, id: string): string {
    return join(this.restorationsDirectory(sessionId), `${id}.json`)
  }
}

/**
 * Open a change journal. The root is created by the first turn that opens, so a
 * deployment that never runs a turn in place leaves no directory behind.
 * @param config - journal root, limits, and optional clock.
 * @returns the journal.
 */
export async function createChangeJournal(config: ChangeJournalConfig): Promise<ChangeJournal> {
  const root = resolve(config.root)
  const limits = resolveChangeJournalLimits(config.limits, 'workspace-change-journal.limits')
  const now = config.now ?? Date.now
  const files = config.files ?? HOST_JOURNAL_FILES
  await purgeTemporaryFilesIfPresent(files, root, now())
  return new FileChangeJournal(files, root, limits, now)
}
