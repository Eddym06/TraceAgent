/** Folds one Turn's tool results into per-file edit totals and tracks the user's keep/undo decisions. */

import type { DiffHunk } from '@eddym06/traceagent-client-ui-primitives'
import type { UndoReport, UndoTurnsCall } from '../contract/undo.ts'
import type { ActivityNodeLike } from './activity-groups.ts'
import type { RevertOutcome } from './EditedFilesDock.tsx'

/** Net line change of one file across a Turn's successful mutations. */
export interface EditedFile {
  /** Path exactly as the tool recorded it (absolute or workspace-relative). */
  readonly path: string
  readonly linesAdded: number
  readonly linesRemoved: number
  /** Applied hunks the tools reported for this path, for the phone review sheet; absent when none were recorded. */
  readonly hunks?: readonly DiffHunk[]
}

/** Hunks of one result's `diffs` metadata that belong to `path`; malformed entries are ignored. */
function hunksFor(meta: Record<string, unknown> | undefined, path: string): DiffHunk[] {
  const diffs = meta?.diffs
  if (!Array.isArray(diffs)) return []
  const hunks: DiffHunk[] = []
  for (const value of diffs) {
    const hunk = record(value)
    if (hunk?.path !== path || typeof hunk.newText !== 'string') continue
    if (hunk.oldText !== null && typeof hunk.oldText !== 'string') continue
    hunks.push({ path, oldText: hunk.oldText, newText: hunk.newText })
  }
  return hunks
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
}

/**
 * Total the persisted `fileDeltas` of every settled, successful tool call.
 * @param nodes - the Turn's nodes in order; only `tool-call` nodes with a settled root count.
 * @returns one entry per path, in first-touched order.
 */
export function collectEdits(nodes: readonly ActivityNodeLike[]): EditedFile[] {
  const totals = new Map<string, { added: number; removed: number; hunks: DiffHunk[] }>()
  for (const node of nodes) {
    if (node.kind !== 'tool-call') continue
    const root = record(record(node.data)?.root)
    if (root?.kind !== 'tool-result' || root.isError === true) continue
    const meta = record(root.meta)
    const deltas = meta?.fileDeltas
    if (!Array.isArray(deltas)) continue
    for (const value of deltas) {
      const row = record(value)
      if (typeof row?.path !== 'string' || row.path === '') continue
      const total = totals.get(row.path) ?? { added: 0, removed: 0, hunks: [] }
      totals.set(row.path, {
        added: total.added + (typeof row.linesAdded === 'number' ? row.linesAdded : 0),
        removed: total.removed + (typeof row.linesRemoved === 'number' ? row.linesRemoved : 0),
        hunks: [...total.hunks, ...hunksFor(meta, row.path)],
      })
    }
  }
  return [...totals].map(([path, total]) => ({
    path,
    linesAdded: total.added,
    linesRemoved: total.removed,
    ...total.hunks.length === 0 ? {} : { hunks: total.hunks },
  }))
}

/** Whether a path as a tool recorded it names a journal path, which is workspace-relative. */
function namesJournalPath(recorded: string, journal: string): boolean {
  const slashed = (value: string): string => value.replaceAll('\\', '/').replace(/^\.\//, '')
  const path = slashed(recorded)
  const relative = slashed(journal)
  return path === relative || path.endsWith(`/${relative}`)
}

/**
 * Find which files an undo restored.
 * @param paths - files as the tools recorded them.
 * @param report - the applied undo, whose paths are workspace-relative.
 * @returns the paths the undo restored.
 */
export function restoredPaths(paths: readonly string[], report: Pick<UndoReport, 'applied'>): string[] {
  return paths.filter(path => report.applied.some(file => namesJournalPath(path, file.path)))
}

/**
 * Restore files through the change journal, for a Turn that ran directly in the workspace and so has no
 * checkpoint to copy from.
 * @param undo - the Host undo call.
 * @param sessionId - Session whose journal holds the prior content.
 * @param turn - the latest Turn; only it is undone.
 * @param paths - files to restore, as the tools recorded them.
 * @returns the requested paths that were restored and those left unchanged.
 */
export async function revertThroughJournal(
  undo: UndoTurnsCall,
  sessionId: string,
  turn: number,
  paths: readonly string[],
): Promise<RevertOutcome> {
  const unchanged = (rest: readonly string[], reason: RevertOutcome['failed'][number]['reason']) => rest.map(path => ({ path, reason }))
  try {
    const plan = await undo({ sessionId, fromTurn: turn, dryRun: true })
    // A turn that ran tools the journal cannot follow, or saw another program
    // change its files, is undone only from the turn's undo dialog, which shows
    // that plan first; a per-file revert here would hide it.
    if ((plan.untracked?.length ?? 0) > 0 || (plan.coverage?.length ?? 0) > 0) {
      return { reverted: [], failed: [], plan: true }
    }
    const journalPaths = [...plan.applied, ...plan.conflicts]
      .map(file => file.path)
      .filter(journal => paths.some(path => namesJournalPath(path, journal)))
    if (journalPaths.length === 0) return { reverted: [], failed: unchanged(paths, 'unavailable') }
    const report = await undo({ sessionId, fromTurn: turn, paths: journalPaths, partial: true })
    const reverted = restoredPaths(paths, report)
    return { reverted, failed: unchanged(paths.filter(path => !reverted.includes(path)), 'failed') }
  } catch {
    // The Host refuses a Turn it has no journal for; the files stay as they are.
    return { reverted: [], failed: unchanged(paths, 'unavailable') }
  }
}

/** Files of one Turn the user has settled. */
export interface ReviewDecisions {
  /** Files the user chose to keep. */
  readonly kept: ReadonlySet<string>
  /** Files restored to their pre-Turn state. */
  readonly reverted: ReadonlySet<string>
}

const EMPTY: ReviewDecisions = { kept: new Set(), reverted: new Set() }

/** Storage seat so decisions survive a reload; the browser provides `localStorage`. */
export interface DecisionStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Per-session keep/undo decisions with change notification and optional persistence. */
export class ReviewDecisionStore {
  private readonly turns = new Map<number, ReviewDecisions>()
  private readonly listeners = new Set<() => void>()

  /**
   * @param storageKey - key under which this session's decisions persist.
   * @param storage - persistence seat; undefined keeps decisions in memory only.
   */
  constructor(private readonly storageKey: string, private readonly storage?: DecisionStorage) {
    const raw = storage?.getItem(storageKey) ?? null
    const stored = raw === null ? undefined : parseStored(raw)
    for (const [turn, decisions] of stored ?? []) this.turns.set(turn, decisions)
  }

  /** Subscribe to any decision change; returns the unsubscriber. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Read one Turn's decisions; the same object is returned until that Turn changes.
   * @param turn - Turn number.
   * @returns the decisions, empty when none were made.
   */
  snapshot(turn: number): ReviewDecisions {
    return this.turns.get(turn) ?? EMPTY
  }

  /**
   * Mark files as kept.
   * @param turn - Turn number.
   * @param paths - files the user keeps.
   */
  keep(turn: number, paths: readonly string[]): void {
    this.add(turn, 'kept', paths)
  }

  /**
   * Mark files as restored.
   * @param turn - Turn number.
   * @param paths - files that were restored.
   */
  markReverted(turn: number, paths: readonly string[]): void {
    this.add(turn, 'reverted', paths)
  }

  private add(turn: number, kind: keyof ReviewDecisions, paths: readonly string[]): void {
    if (paths.length === 0) return
    const current = this.snapshot(turn)
    this.turns.set(turn, { ...current, [kind]: new Set([...current[kind], ...paths]) })
    this.persist()
    for (const listener of this.listeners) listener()
  }

  private persist(): void {
    const body = JSON.stringify([...this.turns].map(([turn, decisions]) => [
      turn, [...decisions.kept], [...decisions.reverted],
    ]))
    try {
      this.storage?.setItem(this.storageKey, body)
    } catch {
      // Quota or disabled storage: decisions stay valid for this page load only.
    }
  }
}

/**
 * Parse persisted decisions; durable-storage boundary, so malformed data means "no decisions".
 * @param raw - stored JSON text.
 * @returns Turn decisions, or undefined when the text is not the expected shape.
 */
function parseStored(raw: string): [number, ReviewDecisions][] | undefined {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    // Corrupt storage is treated as empty.
    return undefined
  }
  if (!Array.isArray(value)) return undefined
  const turns: [number, ReviewDecisions][] = []
  for (const row of value) {
    if (!Array.isArray(row) || typeof row[0] !== 'number' || !Array.isArray(row[1]) || !Array.isArray(row[2])) continue
    turns.push([row[0], {
      kept: new Set(row[1].filter((path): path is string => typeof path === 'string')),
      reverted: new Set(row[2].filter((path): path is string => typeof path === 'string')),
    }])
  }
  return turns
}

/**
 * The page's `localStorage`, when the browser grants access to it.
 * @returns the storage seat, or undefined when access throws (blocked site data, private windows) or no window exists.
 */
export function browserStorage(): DecisionStorage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    // Reading the accessor throws when site data is blocked; decisions then stay in memory.
    return undefined
  }
}
