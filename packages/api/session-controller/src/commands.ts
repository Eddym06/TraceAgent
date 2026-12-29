/** Session commands whose activation policy is explicit at each Remote method. */

import { randomUUID } from 'node:crypto'
import type { Context } from '@eddym06/cordis'
import { brandString } from '@eddym06/traceagent-brand'
import type { Agent, ModelSelection as AgentModelSelection } from '@eddym06/traceagent-agent'
import { AttachmentError } from '@eddym06/traceagent-attachment'
import type {
  AttachmentAdmissionPart, FileAttachmentRef, ImageAttachmentRef,
} from '@eddym06/traceagent-attachment'
import type { FileUploadReceiptId } from '@eddym06/traceagent-client-file-upload/types'
import type {} from '@eddym06/traceagent-client-file-upload'
import {
  ReasoningEffortId, assistantStreamChunks, createUserMessage, freezeMessage,
} from '@eddym06/traceagent-llm'
import type { MessageSource } from '@eddym06/traceagent-llm'
import { isAppendSurfaceEvent, isReplacementSurfaceEvent, SessionLogOffset, SessionSeq } from '@eddym06/traceagent-session'
import type { SessionEvent, SessionHeader, SessionId, UserMessage } from '@eddym06/traceagent-session'
import { SessionQueryError, type SessionObservation } from '@eddym06/traceagent-session-query'
import { SessionTitleInvalidError } from '@eddym06/traceagent-session-title'
import {
  UNDO_REASON_NOT_IN_PLACE, UndoApplyError, UndoUnavailableError,
} from '@eddym06/traceagent-workspace-change-journal'
import type { WorkspaceUndoTarget } from '@eddym06/traceagent-workspace-change-journal'
import { canonicalClientTimeZone } from '@eddym06/traceagent-util-time'
import { assertNever } from '@eddym06/traceagent-util-values'
import { RemoteError, remoteErrorOf } from '@eddym06/traceagent-typert-protocol'
import type { Workspace } from '@eddym06/traceagent-workspace'
import { taHomePath } from '@eddym06/traceagent-home-paths'
import { hasExcludedNodeModules } from '@eddym06/traceagent-workspace-branch-view'
import { SessionProjects } from './project.ts'
import { revertFiles } from './revert-files.ts'
import {
  ApiSessionAgentController,
  ApiSessionCwdConflict,
  ApiSessionNotFound,
  ApiSessionPresetConflict,
  ApiSessionSubagentOwnership,
  apiSessionSubagentOwnershipError,
  hasApiSessionSubagentOwner,
  inspectApiSession,
} from './agent.ts'
import type {
  SessionAttachmentRequest,
  SessionAttachmentValue,
  SessionCancelRequest,
  SessionCancelValue,
  SessionCreateRequest,
  SessionCreateValue,
  SessionForkRequest,
  SessionForkValue,
  SessionPromptRequest,
  SessionPromptValue,
  SessionRenameRequest,
  SessionRenameValue,
  SessionRevertFilesRequest,
  SessionRevertFilesValue,
  SessionSelectModelRequest,
  SessionSelectModelValue,
  SessionUndoTurnsRequest,
  SessionUndoTimelineValue,
  SessionUndoTurnsValue,
  SessionUpdateQueueRequest,
  SessionUpdateQueueValue,
  SessionRequestId,
} from './types.ts'

/** Upper bound on files restored by one request. */
const MAX_REVERT_PATHS = 500

interface SessionReadState {
  readonly id: SessionId
  readonly header: SessionHeader
  readonly events: readonly SessionEvent[]
}

type PromptContentCandidate =
  | SessionPromptRequest['content'][number]
  | Extract<SessionUpdateQueueRequest['action'], { readonly kind: 'edit' }>['content'][number]

function hasPromptContent(content: readonly PromptContentCandidate[]): boolean {
  return content.some(part => part.type !== 'text' || part.text.trim().length > 0)
}

/**
 * Translate a journal failure into the Remote error the client reads.
 * @param error - rejection from an undo, redo, or timeline read.
 * @param sessionId - Session the call named, for the error data.
 * @param action - operation name used in the fallback diagnostic.
 * @returns the Remote error to throw.
 */
function undoRemoteError(error: unknown, sessionId: SessionId, action: string): RemoteError {
  if (error instanceof UndoUnavailableError) {
    return new RemoteError('session/undo-unavailable', error.message, {
      sessionId,
      reason: error.reason,
    })
  }
  if (error instanceof UndoApplyError) {
    return new RemoteError('session/undo-failed', error.message, {
      sessionId,
      failed: [...error.failed],
    })
  }
  return new RemoteError(
    'gateway/internal',
    `${action} failed for session "${sessionId}": ${String(error)}`,
    {},
  )
}

/** Whether an Agent is idle with nothing queued. */
function isQuiet(agent: Agent): boolean {
  return agent.status === 'idle' && agent.inbox.nextTurn.length === 0 && agent.inbox.nextStep.length === 0
}

/**
 * Prefix length that ends with a completed turn and the events logged before the next one starts.
 * @param events - complete log.
 * @param boundary - end of the last turn to keep.
 * @returns the number of leading events to keep.
 */
function cutAfterTurn(events: readonly SessionEvent[], boundary: SessionEvent): SessionLogOffset {
  const next = events.findIndex(event => event.seq > boundary.seq && event.type === 'turn/start')
  return SessionLogOffset(next === -1 ? events.length : next)
}

/** Implements Session business commands delegated by the Session Controller Remote service. */
export class SessionCommandController {
  /** Moves of a conversation into a project directory of its own. */
  readonly projects: SessionProjects

  /**
   * @param ctx - Host context carrying Agent, model, attachment, title, and Workspace services.
   * @param agents - sole owner of create, resume, and Session-local model selection.
   * @param defaultCwd - project directory used when create names neither a Workspace nor a cwd.
   */
  constructor(
    private readonly ctx: Context,
    private readonly agents: ApiSessionAgentController,
    private readonly defaultCwd: string,
  ) {
    this.projects = new SessionProjects(ctx, {
      observe: sessionId => this.observeSource(sessionId),
      continueIn: (source, workspace) => this.continueIn(source, workspace),
      isQuiet,
    })
  }

  /**
   * Create or idempotently adopt one ordinary Session.
   * @param request - requested identity, location, and Agent preset.
   * @returns the Session identity and resolved preset when configured.
   */
  async create(request: SessionCreateRequest): Promise<SessionCreateValue> {
    if (request.workspaceId !== undefined && request.cwd !== undefined) {
      throw new RemoteError('gateway/bad-request', 'session.create accepts workspaceId or cwd, not both', {})
    }
    const sessionId = request.sessionId ?? brandString<SessionId>(`session-${randomUUID()}`)
    let workspace: Workspace | undefined
    if (request.workspaceId !== undefined) {
      workspace = this.ctx.workspaceRegistry.get(request.workspaceId)
      if (workspace === undefined) {
        throw new RemoteError('workspace/not-found', `workspace "${request.workspaceId}" not found`, {
          workspaceId: request.workspaceId,
        })
      }
    }
    const cwd = workspace?.path ?? request.cwd ?? this.defaultCwd
    let adopted: Agent
    try {
      adopted = await this.agents.ensureSession(
        sessionId,
        cwd,
        request.sessionId !== undefined,
        request.agentPreset,
      )
    } catch (error) {
      this.rejectCreation(sessionId, error)
    }
    if (workspace !== undefined) {
      try {
        await workspace.attachSession(sessionId)
      } catch (error) {
        throw new RemoteError(
          'session/workspace-attach-failed',
          `session "${sessionId}" was created but could not attach to workspace "${workspace.id}": ${String(error)}`,
          { sessionId, workspaceId: workspace.id },
        )
      }
    }
    const agentPreset = this.agents.presetForSession(adopted.session)
    return { sessionId, ...(agentPreset === undefined ? {} : { agentPreset }) }
  }

  /**
   * Validate and install one Session-local model selection.
   * @param request - Session identity and requested model selection.
   * @returns the normalized selection installed for the Session.
   */
  async selectModel(request: SessionSelectModelRequest): Promise<SessionSelectModelValue> {
    const agent = await this.resolveAgent(request.sessionId)
    return this.agents.serializeImageAdmission(agent, async () => {
      try {
        const resolved = await this.ctx.llm.resolveCallConfig({
          provider: request.provider,
          model: request.model,
          ...(request.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: ReasoningEffortId(request.reasoningEffort) }),
        })
        const selected: AgentModelSelection = {
          provider: resolved.provider,
          model: resolved.model,
          ...(resolved.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: resolved.reasoningEffort }),
        }
        this.agents.selectForNextRequest(agent, selected)
        try {
          await this.ctx.agentDefaultModel.saveSelection(selected)
        } catch (error) {
          this.ctx.logger.warn(
            `session-controller: model selection changed for the Session but the default was not saved: ${String(error)}`,
          )
        }
        return { selected: { ...selected } }
      } catch (error) {
        if (remoteErrorOf(error) !== undefined) throw error
        throw new RemoteError(
          'session/model-unavailable',
          error instanceof Error ? error.message : String(error),
          { provider: request.provider, model: request.model },
        )
      }
    })
  }

  /**
   * Normalize and append a user-owned Session title.
   * @param request - Session identity and proposed title.
   * @returns the accepted title and durable event sequence.
   */
  async rename(request: SessionRenameRequest): Promise<SessionRenameValue> {
    const agent = await this.resolveAgent(request.sessionId)
    const titles = this.ctx.get('sessionTitle')
    if (titles === undefined) {
      throw new RemoteError('gateway/internal', 'renaming is unavailable: this deployment mounts no session-title service', {})
    }
    try {
      const accepted = titles.rename(agent.session, request.title)
      return { title: accepted.title, seq: accepted.eventSeq }
    } catch (error) {
      if (error instanceof SessionTitleInvalidError) {
        throw new RemoteError('session/title-invalid', error.message, { sessionId: request.sessionId })
      }
      throw new RemoteError(
        'gateway/internal',
        `failed to rename session "${request.sessionId}": ${String(error)}`,
        {},
      )
    }
  }

  /**
   * Restore chosen files to the state they had when one Turn started, copying
   * each file's current content to a backup directory first.
   * @param request - Session, Turn number, and the files to restore.
   * @returns the files restored and the files left unchanged with their reasons.
   */
  async revertFiles(request: SessionRevertFilesRequest): Promise<SessionRevertFilesValue> {
    if (!Number.isSafeInteger(request.turn) || request.turn < 1
      || request.paths.length === 0 || request.paths.length > MAX_REVERT_PATHS) {
      throw new RemoteError('gateway/bad-request', `turn must be a positive integer and paths must list 1 to ${String(MAX_REVERT_PATHS)} files`, {})
    }
    const unavailable = (reason: 'checkpoints-unavailable' | 'turn-not-rewindable' | 'turn-running') =>
      new RemoteError('session/revert-unavailable', `cannot restore files of session "${request.sessionId}": ${reason}`, {
        sessionId: request.sessionId, reason,
      })
    const store = this.ctx.get('workspaceCheckpointStore')
    const views = this.ctx.get('workspaceBranchViews')
    if (store === undefined || views === undefined) throw unavailable('checkpoints-unavailable')
    using source = await this.observeSource(request.sessionId)
    const start = source.events.find(event => event.type === 'turn/start' && event.data.turn === request.turn)
    if (start?.type !== 'turn/start' || start.data.rewindable !== true || start.data.checkpointManifestId === undefined) {
      throw unavailable('turn-not-rewindable')
    }
    const lastStart = source.events.findLast(event => event.type === 'turn/start')
    const lastEnd = source.events.findLast(event => event.type === 'turn/end')
    if (lastStart !== undefined && (lastEnd === undefined || lastEnd.seq < lastStart.seq)) throw unavailable('turn-running')
    const view = await views.get(request.sessionId)
    if (view === undefined) throw unavailable('checkpoints-unavailable')
    try {
      return await revertFiles({
        store, manifestId: start.data.checkpointManifestId, physicalRoot: view.physicalRoot,
        logicalRoot: view.logicalRoot,
        backupDir: taHomePath('undo-backups', request.sessionId, String(Date.now())),
      }, request.paths)
    } catch (error) {
      throw new RemoteError('gateway/internal', `failed to restore files of session "${request.sessionId}": ${String(error)}`, {})
    }
  }

  /**
   * Create a new ordinary Session from one completed-turn prefix.
   * @param request - source Session and optional event anchor.
   * @returns the new Session identity.
   */
  async fork(request: SessionForkRequest): Promise<SessionForkValue> {
    if (request.rewindTurn !== undefined && (
      !Number.isSafeInteger(request.rewindTurn) || request.rewindTurn < 1 || request.atSeq !== undefined
    )) {
      throw new RemoteError('gateway/bad-request', 'rewindTurn must be a positive integer without atSeq', {})
    }
    let atSeq: ReturnType<typeof SessionSeq> | undefined
    try {
      atSeq = request.atSeq === undefined ? undefined : SessionSeq(request.atSeq)
    } catch {
      throw new RemoteError('gateway/bad-request', 'atSeq must be a non-negative safe integer', {})
    }
    let observed: SessionObservation
    try {
      observed = await this.ctx.sessionQuery.observeSession(request.sessionId)
    } catch (error) {
      if (error instanceof SessionQueryError
        && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
        throw new RemoteError('session/not-found', `session "${request.sessionId}" not found`, {
          sessionId: request.sessionId,
        })
      }
      throw new RemoteError(
        'gateway/internal',
        `fork source unavailable for session "${request.sessionId}": ${String(error)}`,
        {},
      )
    }
    using source = observed
    const rewindStart = request.rewindTurn === undefined
      ? undefined
      : source.events.find(event => event.type === 'turn/start' && event.data.turn === request.rewindTurn)
    const rewindManifestId = rewindStart?.type === 'turn/start'
      ? rewindStart.data.checkpointManifestId
      : undefined
    const rewindEnd = request.rewindTurn === undefined
      ? undefined
      : source.events.findLast(event => event.type === 'turn/end' && event.data.turn === request.rewindTurn)
    // An in-place turn has no isolated copy to branch from; its files come back through the change journal, so
    // the conversation may be rewound to it once every journaled turn from there on has been undone.
    const inPlaceRewind = request.rewindTurn !== undefined && rewindStart?.type === 'turn/start'
      && rewindStart.data.rewindable !== true && rewindStart.data.undo !== undefined
    // A text-only session without a workspace has no files to restore. Require
    // a completed suffix and no tool calls; a tool may have external effects.
    const textOnlyRewind = !inPlaceRewind && rewindStart?.type === 'turn/start'
      && source.header.cwd === undefined && rewindEnd?.type === 'turn/end'
      && source.events.every(event => event.seq < rewindStart.seq || event.type !== 'tool/call')
      && source.events.findLast(event => event.type === 'turn/start')?.data.turn
        === source.events.findLast(event => event.type === 'turn/end')?.data.turn
    if (inPlaceRewind) {
      await this.requireJournalUndone(request.sessionId, rewindStart.data.undo?.journalTurn ?? 1)
    } else if (!textOnlyRewind && request.rewindTurn !== undefined && (rewindStart === undefined || rewindStart.type !== 'turn/start'
      || rewindStart.data.rewindable !== true || rewindManifestId === undefined
      || (rewindEnd?.type === 'turn/end' && (rewindEnd.data.nonRewindableReasons?.length ?? 0) > 0))) {
      throw new RemoteError('session/fork-unavailable', 'turn has no rewindable workspace checkpoint', { sessionId: request.sessionId })
    }
    if (rewindManifestId !== undefined) {
      const currentView = await this.ctx.get('workspaceBranchViews')?.get(request.sessionId)
      if (currentView !== undefined && await hasExcludedNodeModules(currentView.physicalRoot)) {
        throw new RemoteError('session/fork-unavailable', 'node_modules is outside the checkpoint scope', { sessionId: request.sessionId })
      }
    }
    const lastSeq = source.events.at(-1)?.seq ?? -1
    const anchoredBoundary = atSeq === undefined
      ? undefined
      : source.events.find(event => event.type === 'turn/end' && event.seq >= atSeq)
    const boundary = anchoredBoundary
      ?? (atSeq === undefined || atSeq > lastSeq
        ? source.events.findLast(event => event.type === 'turn/end')
        : undefined)
    if (boundary === undefined && request.rewindTurn === undefined) {
      throw new RemoteError(
        'session/fork-unavailable',
        atSeq !== undefined && atSeq <= lastSeq
          ? `session "${request.sessionId}" has not completed the turn containing event ${String(atSeq)}`
          : `session "${request.sessionId}" has no completed turn to fork from`,
        { sessionId: request.sessionId },
      )
    }
    const priorTurn = request.rewindTurn === undefined ? undefined : request.rewindTurn - 1
    const previousEnd = rewindStart === undefined ? undefined : source.events.findLast(event =>
      event.type === 'turn/end' && event.data.turn === priorTurn && event.seq < rewindStart.seq)
    if (rewindStart !== undefined && request.rewindTurn !== 1 && previousEnd === undefined) {
      throw new RemoteError('session/fork-unavailable', 'previous turn has not completed', { sessionId: request.sessionId })
    }
    const cut = rewindStart === undefined
      ? cutAfterTurn(source.events, boundary as SessionEvent<'turn/end'>)
      : SessionLogOffset((previousEnd?.seq ?? -1) + 1)
    let workspace: Workspace | undefined
    try {
      workspace = await this.forkWorkspace(source.header)
    } catch (error) {
      throw new RemoteError(
        'gateway/internal',
        `failed to resolve fork workspace for session "${request.sessionId}": ${String(error)}`,
        {},
      )
    }
    const childId = brandString<SessionId>(`session-${randomUUID()}`)
    const composition = await this.agents.composeAgent(this.agents.presetForObservation(source))
    let branchCreated = false
    try {
      if (rewindManifestId !== undefined) {
        const views = this.ctx.get('workspaceBranchViews')
        if (views === undefined || source.header.cwd === undefined) {
          throw new Error('workspace branch views are unavailable')
        }
        await views.create({
          branchId: childId, sessionId: childId, logicalRoot: source.header.cwd,
          manifestId: rewindManifestId,
        })
        branchCreated = true
      }
      await this.createChild(source, { childId, cut, cwd: source.header.cwd, composition })
    } catch (error) {
      if (branchCreated) await this.ctx.get('workspaceBranchViews')?.drop(childId)
      throw new RemoteError(
        'gateway/internal',
        `failed to fork session "${request.sessionId}": ${String(error)}`,
        {},
      )
    }
    if (workspace !== undefined) {
      try {
        await workspace.attachSession(childId)
      } catch (error) {
        throw new RemoteError(
          'session/workspace-attach-failed',
          `session "${childId}" was forked but could not attach to workspace "${workspace.id}": ${String(error)}`,
          { sessionId: childId, workspaceId: workspace.id },
        )
      }
    }
    return { sessionId: childId }
  }

  /**
   * Observe the Session a child will continue from.
   * @param sessionId - source Session.
   * @returns the observation, which the caller disposes.
   */
  private async observeSource(sessionId: SessionId): Promise<SessionObservation> {
    try {
      return await this.ctx.sessionQuery.observeSession(sessionId)
    } catch (error) {
      if (error instanceof SessionQueryError
        && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
        throw new RemoteError('session/not-found', `session "${sessionId}" not found`, { sessionId })
      }
      throw new RemoteError(
        'gateway/internal',
        `fork source unavailable for session "${sessionId}": ${String(error)}`,
        {},
      )
    }
  }

  /**
   * Create the Agent of a Session seeded with a prefix of another one.
   * @param source - Session the prefix comes from.
   * @param child - identity, prefix length, working directory, and Agent composition of the new Session.
   * @returns the published Agent.
   */
  private async createChild(
    source: SessionObservation,
    { childId, cut, cwd, composition }: {
      readonly childId: SessionId
      readonly cut: SessionLogOffset
      readonly cwd: string | undefined
      readonly composition: Awaited<ReturnType<ApiSessionAgentController['composeAgent']>>
    },
  ): Promise<Agent> {
    const { provider, model } = this.ctx.agentDefaultModel.currentSelection()
    const { agent } = await this.ctx.agents.create({
      sessionId: childId,
      seed: source.events.slice(0, cut),
      inheritedEventCount: cut,
      meta: {
        ...(cwd === undefined ? {} : { cwd }),
        parentSession: source.header.id,
        isSeeded: true,
        ...(composition.agentPreset === undefined
          ? {}
          : { agentPreset: composition.agentPreset }),
      },
      agentOptions: { provider, model },
      setup: composition.setup,
    })
    return agent
  }

  /** Continue every completed turn of a Session in the directory of another Workspace. */
  private async continueIn(source: SessionObservation, workspace: Workspace): Promise<Agent> {
    const boundary = source.events.findLast(event => event.type === 'turn/end')
    if (boundary === undefined) {
      throw new RemoteError(
        'session/fork-unavailable',
        `session "${source.header.id}" has no completed turn to continue from`,
        { sessionId: source.header.id },
      )
    }
    return await this.createChild(source, {
      childId: brandString<SessionId>(`session-${randomUUID()}`),
      cut: cutAfterTurn(source.events, boundary),
      cwd: workspace.path,
      composition: await this.agents.composeAgent(this.agents.presetForObservation(source)),
    })
  }

  /**
   * Refuse to run again from a turn when the rewind would not be faithful.
   * @param agent - the Session's Agent.
   * @param turn - turn to run again.
   * @param keepFiles - whether the user chose to leave the files as they are.
   * @returns the seq of the turn's first message, where the rewind cuts.
   * @throws RemoteError when the Agent is busy, the turn is unknown, history before it was compacted
   *   after it started, it ran on an isolated copy, or its file changes are still applied.
   */
  private async assertRewindable(agent: Agent, turn: number, keepFiles: boolean): Promise<number> {
    const sessionId = agent.session.id
    const refuse = (message: string): never => {
      throw new RemoteError('session/fork-unavailable', message, { sessionId })
    }
    if (!isQuiet(agent)) {
      throw new RemoteError('session/agent-busy', 'wait for the agent to finish before running a turn again', { reason: 'busy' })
    }
    using observed = await this.ctx.sessionQuery.observeSession(sessionId)
    const events = observed.events
    const start = events.findLast(event => event.type === 'turn/start' && event.data.turn === turn)
    if (start?.type !== 'turn/start') return refuse('that turn does not exist')
    // A summary written after the turn started can stand for messages from before it.
    if (events.some(event => event.type === 'user/message' && event.seq > start.seq
      && isReplacementSurfaceEvent(event) && event.surfaceOp.startSeq < start.seq)) {
      return refuse('the conversation was compacted after this turn, so it cannot be run again from here')
    }
    if (start.data.rewindable === true) return refuse('this turn ran on an isolated copy; branch from it instead')
    if (!keepFiles && start.data.undo !== undefined) await this.requireJournalUndone(sessionId, start.data.undo.journalTurn)
    const first = events.find(event => event.seq > start.seq && isAppendSurfaceEvent(event) && event.type !== 'system/message')
    return first?.seq ?? refuse('that turn has no message to run again')
  }

  /**
   * Refuse a conversation rewind to an in-place turn whose file changes are still applied.
   * @param sessionId - the in-place Session.
   * @param fromJournalTurn - lowest journal turn the rewound conversation would forget.
   * @throws RemoteError when the deployment journals nothing or a journaled turn from there on is not undone.
   */
  private async requireJournalUndone(sessionId: SessionId, fromJournalTurn: number): Promise<void> {
    const undo = this.ctx.get('workspaceUndo')
    if (undo === undefined) {
      throw new RemoteError('session/fork-unavailable', 'this deployment journals no in-place turn', { sessionId })
    }
    const { turns } = await undo.timeline(sessionId)
    if (turns.some(entry => entry.turn >= fromJournalTurn && (entry.undone === undefined || entry.undone.mode !== 'all'))) {
      throw new RemoteError(
        'session/fork-unavailable',
        'undo the file changes of this turn and the turns after it before rewinding the conversation',
        { sessionId },
      )
    }
  }

  /**
   * Restore one in-place Session's workspace to its state before a turn suffix.
   * @param request - Session, lowest turn to undo, the paths to restore, and the dry-run, force, partial, and allow-limited switches.
   * @returns the files restored or removed, the conflicts left untouched, and the skipped count.
   * @throws RemoteError when the deployment journals nothing, the Session never ran in place,
   *   the turn range is not restorable, another undo is running, or a restore failed after rolling back.
   */
  async undoTurns(request: SessionUndoTurnsRequest): Promise<SessionUndoTurnsValue> {
    if (!Number.isSafeInteger(request.fromTurn) || request.fromTurn < 1) {
      throw new RemoteError('gateway/bad-request', 'fromTurn must be a positive integer', {})
    }
    const undo = await this.inPlaceUndo(request.sessionId)
    try {
      return await undo.undo({
        sessionId: request.sessionId,
        fromTurn: request.fromTurn,
        ...request.paths === undefined ? {} : { paths: request.paths },
        ...request.dryRun === undefined ? {} : { dryRun: request.dryRun },
        ...request.force === undefined ? {} : { force: request.force },
        ...request.partial === undefined ? {} : { partial: request.partial },
        ...request.allowLimited === undefined ? {} : { allowLimited: request.allowLimited },
        ...request.retryConflicts === undefined ? {} : { retryConflicts: request.retryConflicts },
      })
    } catch (error) {
      throw undoRemoteError(error, request.sessionId, 'undo')
    }
  }

  /**
   * Reapply what the newest undone turn left and clear its marker.
   * @param request - Session whose last undo to reverse.
   * @returns the reapplied files and the restoration the redo registered.
   */
  async redoTurns(request: SessionUndoTurnsRequest): Promise<SessionUndoTurnsValue> {
    const undo = await this.inPlaceUndo(request.sessionId)
    try {
      return await undo.redo(request.sessionId)
    } catch (error) {
      throw undoRemoteError(error, request.sessionId, 'redo')
    }
  }

  /**
   * Read one Session's restoration timeline.
   * @param request - Session whose timeline to read.
   * @returns the turns with their undo markers and the restorations, oldest first.
   */
  async undoTimeline(request: SessionUndoTurnsRequest): Promise<SessionUndoTimelineValue> {
    const undo = await this.inPlaceUndo(request.sessionId)
    try {
      return await undo.timeline(request.sessionId)
    } catch (error) {
      throw undoRemoteError(error, request.sessionId, 'timeline')
    }
  }

  /**
   * Resolve the journal-backed undo target for a Session that ran a turn in place.
   * @param sessionId - Session to resolve.
   * @returns the workspace undo target.
   */
  private async inPlaceUndo(sessionId: SessionId): Promise<WorkspaceUndoTarget> {
    const undo = this.ctx.get('workspaceUndo')
    if (undo === undefined) {
      throw new RemoteError('session/undo-unavailable', 'this deployment journals no in-place turn', {
        sessionId,
        reason: UNDO_REASON_NOT_IN_PLACE,
      })
    }
    let observed: SessionObservation
    try {
      observed = await this.ctx.sessionQuery.observeSession(sessionId)
    } catch (error) {
      if (error instanceof SessionQueryError
        && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
        throw new RemoteError('session/not-found', `session "${sessionId}" not found`, { sessionId })
      }
      throw new RemoteError(
        'gateway/internal',
        `undo source unavailable for session "${sessionId}": ${String(error)}`,
        {},
      )
    }
    using source = observed
    const ranInPlace = source.events.some(event =>
      event.type === 'turn/start' && event.data.undo !== undefined)
    if (!ranInPlace) {
      throw new RemoteError('session/undo-unavailable', 'session never ran a turn in place', {
        sessionId,
        reason: UNDO_REASON_NOT_IN_PLACE,
      })
    }
    return undo
  }

  /**
   * Reject empty content, then admit one prompt after Agent and attachment validation.
   * @param request - Session identity, prompt content, source metadata, and delivery mode.
   * @returns acknowledgement that the Agent accepted the prompt.
   */
  async prompt(request: SessionPromptRequest): Promise<SessionPromptValue> {
    if (!hasPromptContent(request.content)) {
      throw new RemoteError(
        'gateway/bad-request',
        'prompt content must include non-whitespace text or an attachment',
        {},
      )
    }
    const clientTimeZone = request.clientTimeZone === undefined
      ? undefined
      : canonicalClientTimeZone(request.clientTimeZone)
    if (request.clientTimeZone !== undefined && clientTimeZone === undefined) {
      throw new RemoteError(
        'session/invalid-time-zone',
        'clientTimeZone must be UTC or a valid IANA Area/Location name',
        { value: request.clientTimeZone },
      )
    }
    if (request.keepFiles === true && request.rewindTurn === undefined) {
      throw new RemoteError('gateway/bad-request', 'keepFiles needs rewindTurn', {})
    }
    const agent = await this.resolveAgent(request.sessionId)
    if (hasPromptRequest(agent, request.requestId)) return { accepted: true }
    const rewindSeq = request.rewindTurn === undefined
      ? undefined
      : await this.assertRewindable(agent, request.rewindTurn, request.keepFiles === true)
    if (rewindSeq !== undefined && request.mode === 'steer') {
      throw new RemoteError('gateway/bad-request', 'a turn is run again as a queued prompt, not a steering one', {})
    }
    const selection = this.agents.selectionFor(agent).current
    if (!routeServed(this.ctx, selection.provider)) {
      throw new RemoteError(
        'session/model-unavailable',
        `no adapter serves provider "${selection.provider}"; select a model for this session`,
        { provider: selection.provider, model: selection.model },
      )
    }
    const source: MessageSource = {
      kind: 'user',
      rpcId: request.requestId,
      ...(clientTimeZone === undefined ? {} : { clientTimeZone }),
      ...(rewindSeq === undefined ? {} : { rewindTurn: request.rewindTurn as number, rewindSeq }),
    }
    const hasImage = request.content.some(part => part.type === 'image')
    const admit = async (): Promise<SessionPromptValue> => {
      try {
        if (hasImage) {
          const current = this.agents.selectionFor(agent).current
          const model = await this.ctx.llm.resolveModelInfo(current.provider, current.model)
          if (model.inputModalities !== undefined && !model.inputModalities.includes('image')) {
            throw new RemoteError(
              'session/attachment-invalid',
              `Model "${current.model}" does not support image input.`,
              { reason: 'MODEL_DOES_NOT_SUPPORT_IMAGES' },
            )
          }
        }
        const admission = resolvePromptFileReceipts(
          request.content,
          receiptId => this.ctx.fileUploads.resolve(agent, receiptId),
        )
        const content = await this.ctx.attachments.admitPromptContent(admission.content)
        const message: UserMessage = createUserMessage({ content, source })
        if (this.ctx.agents.get(agent.id) !== agent) {
          throw new RemoteError(
            'session/not-found',
            `session "${agent.id}" was disposed during prompt admission`,
            { sessionId: agent.id },
          )
        }
        // Anything that arrived while the prompt was being admitted would be rewound with it.
        if (rewindSeq !== undefined && !isQuiet(agent)) {
          throw new RemoteError('session/agent-busy', 'wait for the agent to finish before running a turn again', { reason: 'busy' })
        }
        using binding = this.ctx.fileUploads.bindPrompt(agent, admission.receiptIds, request.requestId)
        if (request.mode === 'steer') agent.steer(message)
        else agent.followup(message)
        binding.commit()
      } catch (error) {
        if (remoteErrorOf(error) !== undefined) throw error
        if (error instanceof AttachmentError) {
          throw new RemoteError('session/attachment-invalid', error.message, { reason: error.code })
        }
        throw new RemoteError('session/agent-busy', 'prompt rejected', { reason: String(error) })
      }
      return { accepted: true }
    }
    return hasImage ? this.agents.serializeImageAdmission(agent, admit) : admit()
  }

  /**
   * Read one durable image after proving the Session log references it.
   * @param request - Session and attachment identities used for authorization.
   * @returns the durable attachment reference and base64-encoded bytes.
   */
  async attachment(request: SessionAttachmentRequest): Promise<SessionAttachmentValue> {
    let source: SessionReadState
    try {
      source = await this.readSessionState(request.sessionId)
    } catch (error) {
      if (error instanceof ApiSessionNotFound) {
        throw new RemoteError('session/not-found', error.message, { sessionId: request.sessionId })
      }
      throw new RemoteError(
        'gateway/internal',
        `attachment authorization unavailable for session "${request.sessionId}": ${String(error)}`,
        {},
      )
    }
    const ref = referencedImage(source.events, String(request.attachmentId))
    if (ref === undefined) {
      throw new RemoteError(
        'session/attachment-invalid',
        'Image is not referenced by this session.',
        { reason: 'ATTACHMENT_NOT_REFERENCED' },
      )
    }
    try {
      const stored = await this.ctx.attachments.readImage(ref)
      return {
        attachment: stored.ref,
        data: Buffer.from(stored.data).toString('base64'),
      }
    } catch (error) {
      if (error instanceof AttachmentError) {
        throw new RemoteError('session/attachment-invalid', error.message, { reason: error.code })
      }
      throw new RemoteError('gateway/internal', 'Unable to read image attachment.', {})
    }
  }

  /**
   * Mutate one still-pending queue occurrence without resuming a cold Agent.
   * @param request - Session, queue item, and requested mutation.
   * @returns acknowledgement that the queue mutation was applied.
   */
  updateQueue(request: SessionUpdateQueueRequest): SessionUpdateQueueValue {
    if (request.action.kind === 'edit') {
      if (request.action.content.some(block => block.type !== 'text')) {
        throw new RemoteError(
          'session/attachment-invalid',
          'queue edits accept text content only',
          { reason: 'QUEUE_EDIT_NON_TEXT' },
        )
      }
      if (!hasPromptContent(request.action.content)) {
        throw new RemoteError(
          'gateway/bad-request',
          'queue edit content must include non-whitespace text',
          {},
        )
      }
    }
    const agent = this.ctx.agents.get(request.sessionId)
    if (agent === undefined) {
      throw new RemoteError('session/queue-item-not-found', 'queued item is no longer pending', { itemId: request.itemId })
    }
    if (hasApiSessionSubagentOwner(this.ctx, agent.session, agent)) {
      const identity = this.ctx.sessionProjections
        .snapshot(agent.session, ['subagent'])
        .values.subagent
      if (identity?.mode !== 'continuable'
        || !agent.session.isOwnSeq(identity.seq)) {
        throw apiSessionSubagentOwnershipError(request.sessionId)
      }
    }
    const nextTurn = agent.inbox.nextTurn.find(message => message.id === request.itemId)
    const nextStep = agent.inbox.nextStep.find(message => message.id === request.itemId)
    const located = nextTurn === undefined
      ? nextStep === undefined ? undefined : { target: 'next-step' as const, message: nextStep }
      : { target: 'next-turn' as const, message: nextTurn }
    if (located === undefined) {
      throw new RemoteError('session/queue-item-not-found', 'queued item is no longer pending', { itemId: request.itemId })
    }
    const { target, message } = located
    if (request.action.kind === 'steer' && (target !== 'next-turn' || agent.status !== 'running')) {
      throw new RemoteError('session/steer-unavailable', 'current turn no longer accepts steering', { itemId: request.itemId })
    }
    switch (request.action.kind) {
      case 'edit':
        agent.inbox.replace(request.itemId, freezeMessage<UserMessage>({
          ...message,
          content: [...request.action.content],
        }))
        break
      case 'remove': {
        agent.inbox.remove(request.itemId)
        const source = message.source
        if (source.kind === 'user' && 'rpcId' in source) {
          this.ctx.fileUploads.retirePrompt(agent, source.rpcId)
        }
        break
      }
      case 'steer':
        agent.inbox.remove(request.itemId)
        agent.steer(message)
        break
      /* v8 ignore next 2 -- closed-union exhaustiveness guard */
      default:
        assertNever(request.action, 'queue action')
    }
    return { accepted: true }
  }

  /**
   * Cancel one live ordinary Agent while retaining pending inbox work.
   * @param request - Session whose active Agent turn is cancelled.
   * @returns acknowledgement that cancellation was requested.
   */
  cancel(request: SessionCancelRequest): SessionCancelValue {
    const agent = this.ctx.agents.get(request.sessionId)
    if (agent === undefined) {
      throw new RemoteError(
        'session/not-found',
        `session "${request.sessionId}" not found (not attached)`,
        { sessionId: request.sessionId },
      )
    }
    if (hasApiSessionSubagentOwner(this.ctx, agent.session, agent)) {
      throw apiSessionSubagentOwnershipError(request.sessionId)
    }
    agent.cancel({ kind: 'user' }, { keepInbox: true })
    return { accepted: true }
  }

  private async resolveAgent(sessionId: SessionId): Promise<Agent> {
    const found = await this.agents.resolveAgent(sessionId)
    if ('error' in found) throw found.error
    return found.agent
  }

  private rejectCreation(sessionId: SessionId, error: unknown): never {
    if (remoteErrorOf(error) !== undefined) throw error
    if (error instanceof ApiSessionPresetConflict) {
      throw new RemoteError('agent-preset/conflict', error.message, {
        sessionId: error.sessionId,
        requestedPreset: error.requestedPreset,
        ...(error.existingPreset === undefined ? {} : { existingPreset: error.existingPreset }),
      })
    }
    if (error instanceof ApiSessionCwdConflict) {
      throw new RemoteError('session/conflict', error.message, {
        sessionId: error.sessionId,
        requestedCwd: error.requestedCwd,
        ...(error.existingCwd === undefined ? {} : { existingCwd: error.existingCwd }),
      })
    }
    if (error instanceof ApiSessionSubagentOwnership) {
      throw apiSessionSubagentOwnershipError(error.sessionId)
    }
    throw new RemoteError('gateway/internal', `failed to create session "${sessionId}": ${String(error)}`, {})
  }

  private async readSessionState(sessionId: SessionId): Promise<SessionReadState> {
    const attached = this.ctx.sessions.get(sessionId)
    if (attached !== undefined) {
      // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
      return { id: attached.id, header: attached.header, events: attached.snapshotEvents() }
    }
    const inspected = await inspectApiSession(this.ctx, sessionId)
    return { id: inspected.meta.id, header: inspected.meta, events: inspected.events }
  }

  private async forkWorkspace(source: SessionHeader): Promise<Workspace | undefined> {
    const workspaces = this.ctx.workspaceRegistry.list()
    const direct = workspaces.find(workspace => workspace.sessionIds.includes(source.id))
    if (direct !== undefined || source.origin !== 'subagent') return direct
    const lineage = await this.ctx.sessionQuery.traceSession(source.id)
    for (const ancestor of lineage.ancestors) {
      const workspace = workspaces.find(candidate => candidate.sessionIds.includes(ancestor.header.id))
      if (workspace !== undefined) return workspace
    }
    return undefined
  }
}

function resolvePromptFileReceipts(
  content: SessionPromptRequest['content'],
  stagedFile: (receiptId: FileUploadReceiptId) => FileAttachmentRef | undefined,
): { readonly content: AttachmentAdmissionPart[]; readonly receiptIds: readonly FileUploadReceiptId[] } {
  const receiptIds = new Set<FileUploadReceiptId>()
  const resolved = content.map((part): AttachmentAdmissionPart => {
    if (part.type !== 'file') return part
    const attachment = stagedFile(part.receiptId)
    if (attachment === undefined) {
      throw new RemoteError(
        'session/attachment-invalid',
        'File was not uploaded for this session.',
        { reason: 'FILE_NOT_STAGED' },
      )
    }
    receiptIds.add(part.receiptId)
    return { type: 'file', attachment }
  })
  return { content: resolved, receiptIds: [...receiptIds] }
}

function hasPromptRequest(agent: Agent, requestId: SessionRequestId): boolean {
  const matches = (message: UserMessage): boolean => {
    const source = message.source
    return source.kind === 'user' && 'rpcId' in source && source.rpcId === requestId
  }
  if (agent.inbox.nextTurn.some(matches) || agent.inbox.nextStep.some(matches)) return true
  // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
  return agent.session.snapshotEvents().some((event) => {
    if (event.type !== 'user/message') return false
    const source = event.data.source
    return source.kind === 'user' && 'rpcId' in source && source.rpcId === requestId
  })
}
function imageBlockIn(
  content: unknown,
  match: (ref: ImageAttachmentRef) => boolean,
): ImageAttachmentRef | undefined {
  if (!Array.isArray(content)) return undefined
  for (const value of content) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
    const block = value as { readonly type?: unknown; readonly attachment?: unknown; readonly content?: unknown }
    if (block.type === 'image' && typeof block.attachment === 'object' && block.attachment !== null) {
      const ref = block.attachment as ImageAttachmentRef
      if (match(ref)) return ref
    }
    if (block.type === 'tool-result') {
      const nested = imageBlockIn(block.content, match)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}

function imageInEvent(
  event: SessionEvent,
  match: (ref: ImageAttachmentRef) => boolean,
): ImageAttachmentRef | undefined {
  const data = event.data as {
    readonly content?: unknown
    readonly message?: { readonly content?: unknown }
    readonly inserted?: readonly { readonly content?: unknown }[]
  }
  const direct = imageBlockIn(data.content, match)
  if (direct !== undefined) return direct
  const message = imageBlockIn(data.message?.content, match)
  if (message !== undefined) return message
  for (const inserted of data.inserted ?? []) {
    const found = imageBlockIn(inserted.content, match)
    if (found !== undefined) return found
  }
  if (event.type === 'assistant/message' || event.type === 'assistant/attempt') {
    for (const chunk of assistantStreamChunks(event.data.stream, 'block-end')) {
      const found = imageBlockIn([chunk.block], match)
      if (found !== undefined) return found
    }
  }
  return undefined
}

function referencedImage(
  events: readonly SessionEvent[],
  attachmentId: string,
): ImageAttachmentRef | undefined {
  for (const event of events) {
    const found = imageInEvent(event, ref => String(ref.attachmentId) === attachmentId)
    if (found !== undefined) return found
  }
  return undefined
}

function routeServed(ctx: Context, provider: string): boolean {
  return ctx.llm.listProviders().some(entry => entry.id === provider)
}
