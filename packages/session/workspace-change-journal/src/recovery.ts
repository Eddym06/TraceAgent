/**
 * Durable plan for an undo in flight. The record names every path the undo will
 * touch, the state each one restores, and the state each one had when the undo
 * started, so a process that dies mid-restore leaves enough behind for the next
 * load to finish the plan or roll it back.
 * @module @eddym06/traceagent-workspace-change-journal/recovery
 */

import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isSafeJournalPath } from './journal.ts'

const OWNER_DIR_MODE = 0o700
const OWNER_FILE_MODE = 0o600
const TEMP_SUFFIX = '.tmp'
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const HASH = /^[a-f0-9]{64}$/

/** Basename of the per-session undo recovery record. */
export const UNDO_RECOVERY_FILE = 'undo.json'

/** One path in an undo recovery plan. */
export interface UndoRecoveryFile {
  /** Path relative to the record's logical root, with `/` separators. */
  readonly path: string
  /** Whether the undo restores prior bytes or removes the path. */
  readonly action: 'restored' | 'removed'
  /** SHA-256 of the bytes to restore, or `null` to remove the path. */
  readonly targetHash: string | null
  /** SHA-256 of the bytes present when the undo started, or `null` when the path was absent. */
  readonly currentHash: string | null
}

/** Recovery plan written before an undo touches the workspace. */
export interface UndoRecoveryRecord {
  /** Record format version. */
  readonly version: 1
  /** Session whose journal supplied the plan. */
  readonly sessionId: string
  /** Lowest one-based turn the undo consumes. */
  readonly fromTurn: number
  /** Absolute logical workspace root every entry path is relative to. */
  readonly root: string
  /** Wall-clock time the undo started. */
  readonly startedAt: number
  /** Every path the undo may touch, in apply order. */
  readonly files: readonly UndoRecoveryFile[]
  /**
   * Whether finishing this plan consumes the selected turns. A path-scoped
   * apply writes false so a crash does not turn a kept path into an undone one.
   * Older records omit it and consume the turns.
   */
  readonly consume?: boolean
  /**
   * Direction the plan applies: `undo` restores the state before the turns and
   * `redo` reapplies what they left. Older records omit it and are undos.
   */
  readonly kind?: 'undo' | 'redo'
}

/** Whether an unknown value is a well-formed recovery entry. */
function isRecoveryFile(value: unknown): value is UndoRecoveryFile {
  if (typeof value !== 'object' || value === null) return false
  const file = value as Partial<UndoRecoveryFile>
  if (typeof file.path !== 'string' || !isSafeJournalPath(file.path)) return false
  if (file.action !== 'restored' && file.action !== 'removed') return false
  const hash = (candidate: unknown): boolean => candidate === null
    || (typeof candidate === 'string' && HASH.test(candidate))
  return hash(file.targetHash) && hash(file.currentHash)
}

/**
 * Parse one recovery record, rejecting content that cannot describe this session.
 * @param value - parsed JSON value.
 * @param sessionId - session directory the record was read from.
 * @returns the record, or `undefined` when it is unusable.
 */
export function parseUndoRecovery(value: unknown, sessionId: string): UndoRecoveryRecord | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Partial<UndoRecoveryRecord>
  if (record.version !== 1 || record.sessionId !== sessionId) return undefined
  if (typeof record.fromTurn !== 'number' || !Number.isSafeInteger(record.fromTurn) || record.fromTurn < 1) return undefined
  if (typeof record.root !== 'string' || record.root.length === 0) return undefined
  if (typeof record.startedAt !== 'number' || !Number.isFinite(record.startedAt)) return undefined
  if (!Array.isArray(record.files) || !record.files.every(isRecoveryFile)) return undefined
  if (record.consume !== undefined && typeof record.consume !== 'boolean') return undefined
  if (record.kind !== undefined && record.kind !== 'redo') return undefined
  return {
    version: 1,
    sessionId,
    fromTurn: record.fromTurn,
    root: record.root,
    startedAt: record.startedAt,
    files: record.files.map(file => ({ ...file })),
    ...record.consume === undefined ? {} : { consume: record.consume },
    ...record.kind === undefined ? {} : { kind: record.kind },
  }
}

/** Sync one directory entry list, ignoring platforms that refuse a directory handle. */
async function syncDirectory(path: string): Promise<void> {
  try {
    const handle = await open(path, 'r')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  } catch {
    // Windows cannot open a directory handle; the rename itself is already durable enough there.
  }
}

/**
 * Atomically publish one recovery record, durable before the first restore write.
 * @param journalRoot - directory of the change journal.
 * @param record - undo recovery record to persist.
 */
export async function writeUndoRecovery(journalRoot: string, record: UndoRecoveryRecord): Promise<void> {
  const target = join(journalRoot, record.sessionId, UNDO_RECOVERY_FILE)
  await mkdir(dirname(target), { recursive: true, mode: OWNER_DIR_MODE })
  const temporary = `${target}.${randomUUID()}${TEMP_SUFFIX}`
  try {
    const handle = await open(temporary, 'wx', OWNER_FILE_MODE)
    try {
      await handle.writeFile(JSON.stringify(record))
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, target)
    await syncDirectory(dirname(target))
  } finally {
    await rm(temporary, { force: true })
  }
}

/**
 * Read every pending recovery record under a journal root.
 * @param journalRoot - absolute journal root.
 * @returns the usable records; malformed ones are reported as undefined entries.
 */
export async function readUndoRecoveries(
  journalRoot: string,
): Promise<Array<{ sessionId: string; record: UndoRecoveryRecord | undefined }>> {
  let sessions
  try {
    sessions = await readdir(journalRoot, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const pending: Array<{ sessionId: string; record: UndoRecoveryRecord | undefined }> = []
  for (const session of sessions) {
    if (!session.isDirectory() || !SESSION_ID.test(session.name)) continue
    let text: string
    try {
      text = await readFile(join(journalRoot, session.name, UNDO_RECOVERY_FILE), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      pending.push({ sessionId: session.name, record: undefined })
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      pending.push({ sessionId: session.name, record: undefined })
      continue
    }
    pending.push({ sessionId: session.name, record: parseUndoRecovery(parsed, session.name) })
  }
  return pending
}

/**
 * Delete one session's recovery record after the plan finished or rolled back.
 * @param journalRoot - absolute journal root.
 * @param sessionId - session that owns the record.
 */
export async function deleteUndoRecovery(journalRoot: string, sessionId: string): Promise<void> {
  // The path is untrusted: a directory or symlink there must not block recovery.
  await rm(join(journalRoot, sessionId, UNDO_RECOVERY_FILE), { force: true, recursive: true })
}
