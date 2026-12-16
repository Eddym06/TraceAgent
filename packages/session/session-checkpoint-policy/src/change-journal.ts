/**
 * Attribution and state tracking for in-place turns: maps a tool execution to
 * its session, captures each mutation into that session's journal turn, and
 * reports unattributed or out-of-root mutations as partial coverage.
 * @module @eddym06/traceagent-session-checkpoint-policy/change-journal
 */

import { relative, resolve } from 'node:path'
import { FsError, fsMutationsSuppressed } from '@eddym06/traceagent-fs'
import type { FileSystem, FsMutationKind, FsObservation, FsTarget } from '@eddym06/traceagent-fs'
import type { SessionId, TurnUndoState } from '@eddym06/traceagent-session'
import {
  CHANGE_JOURNAL_CORRUPT,
  CHANGE_JOURNAL_LIMIT,
  MAX_UNTRACKED_TOOLS_PER_TURN,
  normalizeJournalPath,
} from '@eddym06/traceagent-workspace-change-journal'
import { pathKey } from './path-key.ts'
import type { ChangeJournal, ChangeJournalTurn, ExternalChangeRecord, JournalTurnRecord, PriorFileState } from '@eddym06/traceagent-workspace-change-journal'
import {
  CODE_EXEC_NOT_TRACKED,
  MCP_NOT_TRACKED,
  SHELL_NOT_TRACKED,
  SUBAGENT_NOT_TRACKED,
  TOOL_NOT_TRACKED,
} from './untracked-tools.ts'

/** A tool mutation reached the filesystem without an owning open in-place turn. */
export const UNATTRIBUTED_MUTATION = 'unattributed-mutation'

/** The mutation targets a path outside the session's logical workspace root. */
export const OUTSIDE_WORKSPACE = 'outside-workspace'

/** Opening, sealing, or recording the journal failed for an I/O reason. */
export const CHANGE_JOURNAL_IO = 'change-journal-io'

/** The deployment turned the change journal off, so in-place turns carry no undo. */
export const CHANGE_JOURNAL_DISABLED = 'change-journal-disabled'

/** The external change watcher saw a file this turn had journaled change outside the file tools. */
export const EXTERNAL_CHANGE_DURING_TURN = 'external-change-detected'

/** The external change watcher could not promise to list every change during the turn. */
export const EXTERNAL_COVERAGE_INCOMPLETE = 'external-coverage-incomplete'

/** Directories and model formats omitted from automatic prior-content capture. */
export const DEFAULT_EXCLUDED_DIRECTORIES = ['node_modules', '.venv', 'venv', '__pycache__', '.git', '.hg', '.svn'] as const
/** File extensions the change journal leaves out by default. */
export const DEFAULT_EXCLUDED_EXTENSIONS = [
  '.pt', '.pth', '.safetensors', '.gguf', '.ckpt', '.trama', '.onnx', '.npy', '.npz', '.pkl', '.pickle', '.parquet',
] as const

/** Configuration for paths whose contents should not be retained in the journal. */
export interface JournalExclusions {
  /** Directory names excluded at any depth; replaces the defaults when supplied. */
  directories?: readonly string[]
  /** Case-insensitive file extensions including their leading dot; replaces the defaults when supplied. */
  extensions?: readonly string[]
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry): entry is string => typeof entry === 'string')
}

/**
 * Validate exclusion names before a session can perform filesystem writes.
 * @param config - resolved plugin configuration.
 * @returns the exclusions with every required entry present.
 */
export function resolveJournalExclusions(config: JournalExclusions | undefined): Required<JournalExclusions> {
  const directories = config?.directories ?? DEFAULT_EXCLUDED_DIRECTORIES
  const extensions = config?.extensions ?? DEFAULT_EXCLUDED_EXTENSIONS
  if (!isStringArray(directories) || directories.some(name => name === '' || /[\\/]/.test(name) || name === '.' || name === '..')) {
    throw new Error('changeJournal.exclusions.directories must contain directory names')
  }
  if (!isStringArray(extensions) || extensions.some(extension => !/^\.[^./\\]+$/.test(extension))) {
    throw new Error('changeJournal.exclusions.extensions must contain file extensions beginning with a dot')
  }
  return { directories: [...directories], extensions: [...extensions] }
}

/**
 * Resolve a workspace-relative path against the configured journal exclusions.
 * @param path - path to work on.
 * @param exclusions - patterns left out of the capture.
 * @returns whether the path is excluded from the journal.
 */
export function isExcludedJournalPath(path: string, exclusions: JournalExclusions = {}): boolean {
  const segments = path.replaceAll('\\', '/').split('/')
  const directories = exclusions.directories ?? DEFAULT_EXCLUDED_DIRECTORIES
  const extensions = exclusions.extensions ?? DEFAULT_EXCLUDED_EXTENSIONS
  const name = segments.at(-1)?.toLowerCase() ?? ''
  return segments.slice(0, -1).some(segment => directories.some(directory => directory.toLowerCase() === segment.toLowerCase()))
    || extensions.some(extension => name.endsWith(extension.toLowerCase()))
}

const PARTIAL_REASONS = new Set([
  UNATTRIBUTED_MUTATION,
  OUTSIDE_WORKSPACE,
  SHELL_NOT_TRACKED,
  CODE_EXEC_NOT_TRACKED,
  MCP_NOT_TRACKED,
  SUBAGENT_NOT_TRACKED,
  TOOL_NOT_TRACKED,
  EXTERNAL_CHANGE_DURING_TURN,
  EXTERNAL_COVERAGE_INCOMPLETE,
])

/** Reasons that describe something the journal saw but could not attribute to the turn. */
const COVERAGE_GAPS = new Set([UNATTRIBUTED_MUTATION, EXTERNAL_CHANGE_DURING_TURN, EXTERNAL_COVERAGE_INCOMPLETE])

/** Whether `reason` describes incomplete but still restorable coverage. */
function isPartialReason(reason: string): boolean {
  return PARTIAL_REASONS.has(reason)
}

/**
 * Project journal limits plus tracker-specific reasons into the logged undo
 * state. Partial coverage stays restorable; any other reason makes it unavailable.
 * @param journalTurn - journal turn index.
 * @param reasons - observed limits and coverage reasons.
 * @param untrackedTools - tool names the turn ran that may write outside the journal.
 * @returns the durable state, without `reasons` when fully tracked.
 */
export function turnUndoState(
  journalTurn: number,
  reasons: readonly string[],
  untrackedTools: readonly string[] = [],
): TurnUndoState {
  const unique = [...new Set(reasons)]
  if (unique.length === 0) return { journalTurn, state: 'tracking' }
  const tools = [...new Set(untrackedTools)]
  return {
    journalTurn,
    state: unique.every(isPartialReason) ? 'partial' : 'unavailable',
    reasons: unique,
    ...tools.length === 0 ? {} : { untrackedTools: tools },
  }
}

/**
 * Read a target's prior state for capture.
 * @param files - the filesystem seam.
 * @param target - the resolved target about to be mutated.
 * @param maxBytes - largest content the journal may store.
 * @returns the absent, too-large, or file state.
 * @throws when the backend fails for a reason other than the size cap.
 */
export async function readFileState(
  files: Pick<FileSystem, 'stat' | 'readBytes'>,
  target: FsTarget,
  maxBytes: number,
): Promise<PriorFileState> {
  const info = await files.stat(target)
  if (info === undefined) return { kind: 'absent' }
  const size = info.size ?? 0
  if (info.type !== 'file') return { kind: 'too-large', size }
  if (size > maxBytes) return { kind: 'too-large', size }
  try {
    return { kind: 'file', bytes: await files.readBytes(target, undefined, maxBytes) }
  } catch (error) {
    if (error instanceof FsError && error.code === 'FS_TOO_LARGE') return { kind: 'too-large', size }
    throw error
  }
}

/** Readers used by the in-place tracker at capture and seal time. */
export interface FileSystemStateReader {
  /** Read the state of a resolved target immediately before its mutation. */
  prior(target: FsTarget): Promise<PriorFileState>
  /** Read one journal-relative path at seal time. */
  after(root: string, path: string, expected?: FsObservation): Promise<PriorFileState>
}

/**
 * Build capture and seal readers over an optional filesystem service.
 * @param getFiles - resolves the mounted filesystem service, if any.
 * @param maxBytes - largest content the journal may store.
 * @returns the readers; each throws when no filesystem is mounted.
 */
export function createFileSystemStateReader(
  getFiles: () => FileSystem | undefined,
  maxBytes: number,
): FileSystemStateReader {
  const required = (): FileSystem => {
    const files = getFiles()
    if (files === undefined) throw new Error('change journal requires the filesystem service')
    return files
  }
  return {
    prior: async target => await readFileState(required(), target, maxBytes),
    after: async (root, path, expected) => {
      const files = required()
      const target = await files.resolve(path, { cwd: root })
      const matches = (info: Awaited<ReturnType<FileSystem['stat']>>): boolean => expected === undefined
        || (expected.kind === 'absent' ? info === undefined : info?.version === expected.version)
      if (!matches(await files.stat(target))) throw new Error('file changed after the agent mutation')
      const state = await readFileState(files, target, maxBytes)
      if (!matches(await files.stat(target))) throw new Error('file changed while sealing the agent mutation')
      return state
    },
  }
}

/** One open in-place turn and the state reported to its session event. */
interface OpenTurn {
  readonly sessionId: SessionId
  readonly turn: number
  readonly root: string
  readonly handle: ChangeJournalTurn | undefined
  readonly reasons: Set<string>
  readonly untrackedTools: string[]
  readonly observed: Map<string, FsObservation>
  /** Journal-relative paths this turn captured, to tell which external changes affect its undo. */
  readonly touched: Set<string>
  /** Journal-relative paths the external watcher reported outside a shell command during this turn. */
  readonly externalSeen: Set<string>
  readonly onState: ((state: TurnUndoState) => void) | undefined
  state: TurnUndoState
}

/** Session attribution for one tool execution object. */
interface ActorEntry {
  readonly sessionId: SessionId
  readonly inPlace: boolean
  readonly pending: Set<string>
}

/** Inputs for {@link createInPlaceChangeJournal}. */
export interface InPlaceChangeJournalOptions {
  /** Durable journal shared by every in-place session. */
  readonly journal: ChangeJournal
  /** Files omitted from automatic content capture. */
  readonly exclusions?: JournalExclusions
  /** Read a target's state immediately before its mutation. */
  readPrior(target: FsTarget): Promise<PriorFileState>
  /** Read a journal-relative path at seal time. */
  readAfter(root: string, path: string, expected?: FsObservation): Promise<PriorFileState>
  /** Called with the sealed record once `seal` persisted it, so watchers can learn the after hashes. */
  onSealed?(sessionId: SessionId, record: JournalTurnRecord): void
  /** Diagnostic sink for unattributable events and failed journal operations. */
  warn?(message: string): void
  /** Resolves once a startup undo recovery finished; never rejects. */
  whenReady?(): Promise<void>
  /**
   * Takes this session's undo lock, resolving once an in-flight undo finished.
   * The caller releases it after registering the opened turn, so no undo can
   * start in between.
   * @param sessionId - session opening a turn.
   * @returns the release function.
   */
  claimTurn?(sessionId: SessionId): Promise<() => void>
}

/** In-place turn tracking over one change journal. */
export interface InPlaceChangeJournal {
  /** Mutations seen without an owning open in-place turn. */
  readonly unattributed: number
  /**
   * Open a turn's journal. Never throws: a failure is reported as an
   * unavailable state so the user turn continues.
   * @param sessionId - session running in place.
   * @param turn - one-based turn index.
   * @param root - absolute logical workspace root.
   * @param onState - invoked whenever the state changes during the turn.
   * @returns the initial state.
   */
  open(sessionId: SessionId, turn: number, root: string, onState?: (state: TurnUndoState) => void): Promise<TurnUndoState>
  /**
   * Seal a turn's journal and return its final state.
   * @param sessionId - session running in place.
   * @param turn - one-based turn index.
   * @returns the final state, or `undefined` when this turn is not open.
   */
  seal(sessionId: SessionId, turn: number): Promise<TurnUndoState | undefined>
  /**
   * Attribute one tool execution to a session.
   * @param actor - the tool execution object also installed as the mutation actor.
   * @param sessionId - owning session.
   * @param inPlace - whether that session has an open in-place turn.
   */
  registerActor(actor: object, sessionId: SessionId, inPlace: boolean): void
  /**
   * Forget one tool execution.
   * @param actor - the tool execution object.
   */
  unregisterActor(actor: object): void
  /**
   * Whether a session currently has an open in-place journal turn.
   * @param sessionId - session identity.
   * @returns true when mutations from that session can be captured.
   */
  isInPlace(sessionId: SessionId): boolean
  /**
   * Record that a tool that may change files outside the journal is about to
   * run. Called before dispatch, so a later failure cannot hide the gap.
   * @param sessionId - session running in place.
   * @param name - model-facing tool name.
   * @param reason - coverage reason the tool's classification assigns.
   */
  noteUntrackedTool(sessionId: SessionId, name: string, reason: string): void
  /**
   * React to a record of the external change watcher: a change to a path this
   * turn journaled, or a gap in the watcher's coverage, marks the turn partial.
   * @param sessionId - session whose watcher produced the record.
   * @param record - the timeline record.
   */
  noteExternalRecord(sessionId: SessionId, record: ExternalChangeRecord): void
  /**
   * Mark the open turn as lacking complete external change coverage.
   * @param sessionId - session running in place.
   */
  noteExternalCoverage(sessionId: SessionId): void
  /** Record a pre-command state detected by a bounded external comparison. */
  captureExternal(sessionId: SessionId, path: string, prior: PriorFileState): Promise<void>
  /**
   * Capture one mutation for the actor's session.
   * @param actor - the ambient mutation actor, or `undefined`.
   * @param target - the target about to be mutated.
   * @param kind - mutation family, kept for diagnostics.
   * @returns after the prior state is durable.
   */
  capture(actor: object | undefined, target: FsTarget, kind: FsMutationKind): Promise<void>
  /** Record the version returned by a tracked mutation, when available. */
  observe(actor: object | undefined, target: FsTarget, observation: FsObservation): void
  /** Drop every attribution and open turn without performing I/O. */
  close(): void
}

/** Describe a thrown value without assuming it is an `Error`. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Classify a failed journal open without parsing backend-specific codes. */
function openFailureReason(error: unknown): string {
  return /corrupt/i.test(messageOf(error)) ? CHANGE_JOURNAL_CORRUPT : CHANGE_JOURNAL_IO
}

/** Journal spelling of a mutated target, or `undefined` when it escapes the root. */
function relativeJournalPath(root: string, target: FsTarget): string | undefined {
  try {
    return normalizeJournalPath(relative(root, resolve(target.displayPath)))
  } catch {
    return undefined
  }
}

/**
 * Create in-place turn tracking. The tracker owns no filesystem work beyond the
 * journal it is given and never throws from `open` or `seal`; only a capture
 * rejection propagates, which keeps a mutation fail-closed when it cannot be
 * recorded.
 * @param options - journal, readers, and diagnostics.
 * @returns the tracker.
 */
export function createInPlaceChangeJournal(options: InPlaceChangeJournalOptions): InPlaceChangeJournal {
  const turns = new Map<SessionId, OpenTurn>()
  const actors = new WeakMap<object, ActorEntry>()
  let unattributed = 0

  function mark(open: OpenTurn, reason: string, tool?: string): void {
    const known = open.reasons.has(reason)
    open.reasons.add(reason)
    const recordsTool = tool !== undefined
      && !open.untrackedTools.includes(tool)
      && open.untrackedTools.length < MAX_UNTRACKED_TOOLS_PER_TURN
    if (recordsTool) open.untrackedTools.push(tool)
    if (known && !recordsTool) return
    const state = turnUndoState(open.turn, [...open.reasons], open.untrackedTools)
    open.state = state
    open.onState?.(state)
  }

  function markUnattributed(): void {
    unattributed += 1
    for (const open of turns.values()) {
      if (open.handle !== undefined) mark(open, UNATTRIBUTED_MUTATION)
    }
  }

  return {
    get unattributed() {
      return unattributed
    },
    async open(sessionId, turn, root, onState) {
      // A pending recovery rewrites workspace files before any turn exists.
      await options.whenReady?.()
      // The undo lock is claimed before the first await of the journal open and
      // released only after the handle is registered: a finishing undo hands the
      // lock to this call inside its own release, so an undo cannot slip into the
      // gap and restore over a turn it never saw.
      const release = await options.claimTurn?.(sessionId)
      try {
        const existing = turns.get(sessionId)
        if (existing?.turn === turn) return existing.state
        if (existing !== undefined) {
          // A newer turn supersedes an unsealed one; the older record stays open on disk and non-undoable.
          turns.delete(sessionId)
        }
        let handle: ChangeJournalTurn | undefined
        const reasons = new Set<string>()
        try {
          handle = await options.journal.begin(sessionId, turn, root)
          if (handle.limited) reasons.add(CHANGE_JOURNAL_LIMIT)
        } catch (error) {
          reasons.add(openFailureReason(error))
          options.warn?.(`change journal turn ${turn} could not open: ${messageOf(error)}`)
        }
        const state = turnUndoState(turn, [...reasons])
        turns.set(sessionId, {
          sessionId,
          turn,
          root,
          handle,
          reasons,
          untrackedTools: [],
          observed: new Map(),
          touched: new Set(),
          externalSeen: new Set(),
          onState,
          state,
        })
        return state
      } finally {
        release?.()
      }
    },
    async seal(sessionId, turn) {
      const open = turns.get(sessionId)
      if (open === undefined || open.turn !== turn) return undefined
      turns.delete(sessionId)
      if (open.handle === undefined) return open.state
      // The shell comparison may journal a path after the watcher reported it.
      for (const key of open.externalSeen) if (open.touched.has(key)) mark(open, EXTERNAL_CHANGE_DURING_TURN)
      try {
        // Coverage gaps go into the durable record so an undo can name them later;
        // tool gaps are already kept as `untrackedTools`.
        const record = await open.handle.seal({
          read: async path => await options.readAfter(open.root, path, open.observed.get(path)),
          coverage: [...open.reasons].filter(reason => COVERAGE_GAPS.has(reason)),
        })
        const state = turnUndoState(turn, [...record.limits, ...open.reasons], record.untrackedTools ?? open.untrackedTools)
        open.state = state
        open.onState?.(state)
        try {
          options.onSealed?.(sessionId, record)
        } catch (error) {
          options.warn?.(`change journal turn ${turn} sealed listener failed: ${messageOf(error)}`)
        }
        return state
      } catch (error) {
        options.warn?.(`change journal turn ${turn} could not seal: ${messageOf(error)}`)
        const state = turnUndoState(turn, [...open.reasons, CHANGE_JOURNAL_IO])
        open.state = state
        open.onState?.(state)
        return state
      }
    },
    registerActor(actor, sessionId, inPlace) {
      actors.set(actor, { sessionId, inPlace, pending: new Set() })
    },
    unregisterActor(actor) {
      actors.delete(actor)
    },
    isInPlace(sessionId) {
      return turns.get(sessionId)?.handle !== undefined
    },
    noteUntrackedTool(sessionId, name, reason) {
      const open = turns.get(sessionId)
      if (open?.handle === undefined) return
      mark(open, reason, name)
      // The name reaches the record asynchronously; the state already carries it.
      void open.handle.noteUntracked(name).catch((error: unknown) => {
        options.warn?.(`change journal turn ${open.turn} could not record tool ${name}: ${messageOf(error)}`)
      })
    },
    noteExternalRecord(sessionId, record) {
      const open = turns.get(sessionId)
      if (open?.handle === undefined) return
      if (record.kind === 'gap') {
        const unrecovered = record.reconciled === false || record.gap === 'watcher-failed' || record.gap === 'root-unavailable'
        if (unrecovered) mark(open, EXTERNAL_COVERAGE_INCOMPLETE)
        return
      }
      // A change during a shell command is already covered by the command's own coverage reason.
      if (record.path === undefined || record.phase === 'shell') return
      const key = pathKey(record.path)
      open.externalSeen.add(key)
      if (open.touched.has(key)) mark(open, EXTERNAL_CHANGE_DURING_TURN)
    },
    noteExternalCoverage(sessionId) {
      const open = turns.get(sessionId)
      if (open?.handle !== undefined) mark(open, EXTERNAL_COVERAGE_INCOMPLETE)
    },
    async captureExternal(sessionId, path, prior) {
      const open = turns.get(sessionId)
      if (open?.handle === undefined) return
      open.touched.add(pathKey(normalizeJournalPath(path)))
      await open.handle.capture(normalizeJournalPath(path), prior, { origin: 'shell-comparison' })
      if (open.handle.limited) mark(open, CHANGE_JOURNAL_LIMIT)
    },
    async capture(actor, target, _kind) {
      // Restoring a journaled turn writes files no turn owns; capturing that would
      // journal the undo itself and report the restored turn as partial.
      if (fsMutationsSuppressed()) return
      const owner = actor === undefined ? undefined : actors.get(actor)
      if (owner !== undefined && !owner.inPlace) return
      const open = owner === undefined ? undefined : turns.get(owner.sessionId)
      if (open === undefined || open.handle === undefined) {
        markUnattributed()
        return
      }
      const path = relativeJournalPath(open.root, target)
      if (path === undefined) {
        mark(open, OUTSIDE_WORKSPACE)
        return
      }
      // Record the coverage gap durably without reading or copying excluded content.
      // The journal's existing limited-entry contract also prevents undo from
      // deleting a newly created excluded file whose prior state was not read.
      await open.handle.capture(path, isExcludedJournalPath(path, options.exclusions)
        ? { kind: 'too-large', size: 0 }
        : () => options.readPrior(target))
      owner?.pending.add(path)
      open.touched.add(pathKey(path))
      if (open.handle.limited) mark(open, CHANGE_JOURNAL_LIMIT)
    },
    observe(actor, target, observation) {
      const owner = actor === undefined ? undefined : actors.get(actor)
      const open = owner === undefined ? undefined : turns.get(owner.sessionId)
      if (owner === undefined || open === undefined) return
      const path = relativeJournalPath(open.root, target)
      if (path === undefined || !owner.pending.delete(path)) return
      open.observed.set(path, observation)
    },
    close() {
      turns.clear()
    },
  }
}
