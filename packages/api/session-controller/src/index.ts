/** Session Remote owner: cold reads, explicit Agent commands, and live control state. */

import { hostname } from 'node:os'
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { errorChain } from '@eddym06/traceagent-llm'
import type {} from '@eddym06/traceagent-client-file-upload'
import { canOpenNativePath, nativeFileManager, openNativePath, revealNativePath } from '@eddym06/traceagent-native-command'
import type { SessionId } from '@eddym06/traceagent-session'
import type { SessionInspection } from '@eddym06/traceagent-session-persistence'
import type { SessionObservation } from '@eddym06/traceagent-session-query'
import {
  diffManifests, type CheckpointStore,
} from '@eddym06/traceagent-workspace-checkpoint-store'
import type { WorkspaceUndoTarget } from '@eddym06/traceagent-workspace-change-journal'
import { Remote, RemoteError, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import {
  ApiSessionAgentController,
  inspectApiSession,
  type ApiSessionAgentResult,
} from './agent.ts'
import { SessionCommandController } from './commands.ts'
import { jobViewOf, SessionControlController } from './control.ts'
import type {} from '@eddym06/traceagent-tools'
import { UserTerminalError, UserTerminals } from './terminals.ts'
import { SessionHistoryController } from './history.ts'
import { SessionFileReferences } from './file-references.ts'
import { ApiSessionList } from './list.ts'
import { buildModelCatalog } from './catalog.ts'
import { installModelSelectionProjection } from './model-selection-projection.ts'
import { SessionSkillCatalog } from './skill-catalog.ts'
import { SessionMediaReferences } from './media-references.ts'
import { SessionWorkspaceMerger } from './workspace-merge.ts'
import { proposeWorkspaceMergeText } from './workspace-merge-proposer.ts'
import { SessionPromptTurnWaiter } from './prompt-test.ts'
import type {
  ModelCatalog,
  SessionAttachmentRequest,
  SessionAttachmentValue,
  SessionCancelRequest,
  SessionCancelValue,
  SessionCheckpointUsageValue,
  SessionCheckpointDiffRequest,
  SessionCheckpointDiffValue,
  SessionCheckpointStorageBySessionValue,
  SessionControlFrame,
  SessionCreateRequest,
  SessionCreateValue,
  SessionFollowFrame,
  SessionFollowRequest,
  SessionForkRequest,
  SessionForkValue,
  SessionProjectPlanRequest,
  SessionProjectPlanValue,
  SessionProjectRequest,
  SessionProjectValue,
  SessionJobKillValue,
  SessionJobOutputValue,
  SessionJobRequest,
  SessionTerminalFrame,
  SessionTerminalListValue,
  SessionTerminalOpenRequest,
  SessionTerminalOpenValue,
  SessionTerminalRef,
  SessionTerminalResizeRequest,
  SessionTerminalWriteRequest,
  SessionListRequest,
  SessionListValue,
  SessionMergeApplyRequest,
  SessionMergeApplyValue,
  SessionMergePreviewRequest,
  SessionMergePreviewValue,
  SessionMergeProposalRequest,
  SessionMergeProposalValue,
  SessionOpenWorkspacePathRequest,
  SessionOpenWorkspacePathValue,
  SessionPage,
  SessionPageRequest,
  SessionPromptRequest,
  SessionPromptValue,
  SessionPromptTestRequest,
  SessionPromptTestValue,
  SessionRequestId,
  SessionRenameRequest,
  SessionRenameValue,
  SessionRevertFilesRequest,
  SessionRevertFilesValue,
  SessionSearchRequest,
  SessionSearchValue,
  SessionSelectModelRequest,
  SessionSelectModelValue,
  SessionUndoTurnsRequest,
  SessionUndoTimelineValue,
  SessionUndoTurnsValue,
  SessionUpdateQueueRequest,
  SessionUpdateQueueValue,
} from './types.ts'

export type * from './types.ts'
export { ApiSessionNotFound } from './agent.ts'
export { SessionFileReferences } from './file-references.ts'
export { SessionSkillCatalog } from './skill-catalog.ts'

declare module '@eddym06/cordis' {
  interface Context {
    /** Host Session business API and Remote namespace owner. */
    sessionController: SessionController
    /** Optional local checkpoint store exposed by the session checkpoint policy. */
    workspaceCheckpointStore: CheckpointStore
    /** Optional change-journal undo exposed by the session checkpoint policy. */
    workspaceUndo: WorkspaceUndoTarget
  }
}

/** Session Controller deployment policy. */
export interface Config {
  /** Override platform desktop-opener detection. */
  readonly nativeOpen?: boolean
}

/** Host integrations replaceable by direct unit tests. */
export interface SessionControllerInternals {
  /** Native default-application handoff. */
  readonly openPath?: (path: string, signal: AbortSignal) => Promise<void>
  /** Native file-manager handoff. */
  readonly revealPath?: (path: string, signal: AbortSignal) => Promise<void>
  /** Native handoff availability probe. */
  readonly canOpenPath?: () => boolean
}

/** Host service backing the generated `ctx.remote.session` namespace. */
export class SessionController extends TypertRemoteService {
  static inject = [
    'agentDefaultModel',
    'agents',
    'attachments',
    'fileUploads',
    'llm',
    'sessions',
    'sessionProjections',
    'sessionQuery',
    'typert',
    'workspaceRegistry',
  ]

  static Config: z<Config> = z.object({
    nativeOpen: z.boolean(),
  })

  private readonly agents: ApiSessionAgentController
  private readonly commands: SessionCommandController
  private readonly controlState: SessionControlController
  private readonly history: SessionHistoryController
  private readonly listState: ApiSessionList
  private readonly openPath: (path: string, signal: AbortSignal) => Promise<void>
  private readonly revealPath: (path: string, signal: AbortSignal) => Promise<void>
  private readonly canOpenPath: () => boolean
  private readonly promotions = new Set<Promise<void>>()
  private readonly promptWaiters = new Set<SessionPromptTurnWaiter>()
  private readonly terminals: UserTerminals

  /**
   * @param ctx - Host context containing the Session capability assembly.
   * @param config - native-opener deployment policy.
   * @param internals - host integrations replaceable by direct unit tests.
   */
  constructor(ctx: Context, config: Config, internals: SessionControllerInternals = {}) {
    super(ctx, 'sessionController', { namespace: 'session' })
    installModelSelectionProjection(ctx)
    this.agents = new ApiSessionAgentController(ctx)
    this.terminals = new UserTerminals(ctx)
    const tools = ctx.get('tools')
    if (tools !== undefined) {
      ctx.effect(() => tools.register({
        name: 'terminal_dynamics_read',
        description: 'Read output from the user-launched terminal-dynamics window (or another user UI terminal) in the current session.',
        parameters: {
          type: 'object',
          properties: {
            terminalId: { type: 'string', description: 'Optional terminal id (defaults to "terminal-dynamics").' },
          },
          additionalProperties: false,
        },
        output: {
          schema: { type: 'string' },
          render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
        },
        execute: (rawArgs, exec) => {
          const args = typeof rawArgs === 'object' && rawArgs !== null ? rawArgs as Record<string, unknown> : {}
          const agent = exec.agent
          if (agent === undefined) {
            return Promise.resolve({ content: [{ type: 'text', text: 'No active session agent.' }], isError: true })
          }
          const requested = typeof args['terminalId'] === 'string' && args['terminalId'] !== ''
            ? args['terminalId']
            : 'terminal-dynamics'
          const snapshot = this.terminals.read(agent.id, requested)
          if (snapshot === undefined) {
            const open = this.terminals.list(agent.id)
            const note = open.length === 0
              ? `Terminal "${requested}" is not open.`
              : `Terminal "${requested}" is not open. Active terminals: ${open.join(', ')}`
            return Promise.resolve({ content: [{ type: 'text', text: note }], isError: false })
          }
          const cleaned = snapshot.text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
          const status = snapshot.exited ? `exited (${String(snapshot.exitCode)})` : 'running'
          return Promise.resolve({
            content: [{ type: 'text', text: `[${requested} · ${status}]\n${cleaned}` }],
            isError: false,
          })
        },
      }), 'session-controller: terminal_dynamics_read tool')
    }
    this.commands = new SessionCommandController(ctx, this.agents, process.cwd())
    ctx.effect(() => ctx.fileUploads.registerAgentResolver(async (sessionId) => {
      const result = await this.agents.resolveAgent(sessionId)
      if ('error' in result) throw result.error
      return result.agent
    }), 'session-controller: file-upload Agent resolver')
    this.controlState = new SessionControlController(ctx)
    // Registered before history so reverse-order teardown closes every
    // follower before waiting for already-admitted promotions.
    ctx.effect(() => async () => {
      await Promise.allSettled([...this.promotions])
    }, 'session-controller.promotions')
    this.history = new SessionHistoryController(ctx, (observation) => { this.promote(observation) })
    this.listState = new ApiSessionList(ctx)
    this.openPath = internals.openPath ?? openNativePath
    this.revealPath = internals.revealPath ?? revealNativePath
    this.canOpenPath = internals.canOpenPath
      ?? (() => config.nativeOpen ?? (internals.openPath !== undefined || canOpenNativePath()))
    ctx.plugin(SessionFileReferences)
    ctx.plugin(SessionMediaReferences)
    ctx.plugin(SessionSkillCatalog)

    ctx.on('session/created', (session) => {
      ctx.emit('api-session/added', this.listState.summaryFor(session))
    })
    ctx.on('session/disposed', (session) => {
      ctx.emit('api-session/removed', session.id)
    })
    ctx.on('agent/status', ({ agent, status }) => {
      ctx.emit('api-session/status', agent.id, status === 'running')
    })
    ctx.on('agent/error', ({ agent, error }) => {
      ctx.emit('api-session/error', agent.id, errorChain(error))
    })
    ctx.on('session/event', (session, event) => {
      for (const waiter of this.promptWaiters) waiter.observe(session.id, event)
      if (event.type === 'request/header') {
        const agent = ctx.agents.get(session.id)
        if (agent?.session === session) this.agents.consumeSelection(
          agent,
          event.data.header.config.provider,
          event.data.header.config.model,
          event.data.header.config.reasoningEffort,
        )
      }
      if (event.type !== 'user/message' || event.data.source.kind !== 'user') return
      ctx.emit('api-session/activity', session.id, event.time)
    })
  }

  private promote(observation: SessionObservation): void {
    const sessionId = observation.header.id
    const task = (async () => {
      using ownedObservation = observation
      const result = await this.agents.resolveObservedAgent(ownedObservation)
      if ('error' in result) this.ctx.emit('api-session/error', sessionId, result.error.message)
    })().catch((error: unknown) => {
      this.ctx.logger.error(`session-controller: background activation for "${sessionId}" failed: ${errorChain(error)}`)
    })
    this.promotions.add(task)
    void task.finally(() => { this.promotions.delete(task) })
  }

  /**
   * Resolve or resume one ordinary Session for another Host API domain.
   * @param sessionId - Session identity whose Agent owns the operation.
   * @returns the live Agent or the stable Session-domain failure.
   */
  resolveAgent(sessionId: SessionId): Promise<ApiSessionAgentResult> {
    return this.agents.resolveAgent(sessionId)
  }

  /**
   * Inspect one attached or persisted Session without activating its Agent.
   * @param sessionId - durable Session identity.
   * @param signal - optional caller cancellation for persistence reads.
   * @returns the current attached state or persisted header and event prefix.
   */
  inspect(
    sessionId: SessionId,
    signal?: AbortSignal,
  ): Promise<SessionInspection> {
    const attached = this.ctx.sessions.get(sessionId)
    if (attached !== undefined) {
      return Promise.resolve({
        meta: attached.header,
        inheritedEventCount: attached.inheritedEventCount,
        // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
        events: attached.snapshotEvents(),
      })
    }
    return inspectApiSession(this.ctx, sessionId, signal)
  }

  /**
   * Read all visible Session rows without resuming an Agent.
   * @param _request - reserved empty list request.
   * @param signal - cancellation for persistence reads.
   * @returns visible Session summaries ordered by activity.
   */
  @Remote('list')
  async list(_request: SessionListRequest, signal: AbortSignal): Promise<SessionListValue> {
    return { items: await this.listState.list(signal) }
  }

  /**
   * Read checkpoint storage usage without changing retention or workspace state.
   * @returns store-wide blob, manifest and byte totals, or an unavailable marker without a store.
   */
  @Remote('checkpointUsage')
  async checkpointUsage(): Promise<SessionCheckpointUsageValue> {
    const store = this.ctx.get('workspaceCheckpointStore')
    if (store === undefined) return { available: false, blobs: 0, manifests: 0, bytesTotal: 0 }
    return { available: true, ...await store.usage() }
  }

  /**
   * Compare two retained checkpoints owned by the requested Session.
   * @param request - the Session and the base and head manifests to compare.
   * @returns the changed entries with their added and removed line totals.
   */
  @Remote('checkpointDiff')
  async checkpointDiff(request: SessionCheckpointDiffRequest): Promise<SessionCheckpointDiffValue> {
    const store = this.ctx.get('workspaceCheckpointStore')
    if (store === undefined) throw new RemoteError(
      'session/merge-unavailable', 'workspace checkpoints are unavailable', {},
    )
    const [base, head] = await Promise.all([
      store.get(request.baseManifestId), store.get(request.headManifestId),
    ])
    if (base.sessionId !== request.sessionId || head.sessionId !== request.sessionId
      || base.branchId !== request.sessionId || head.branchId !== request.sessionId) {
      throw new RemoteError('session/fork-unavailable', 'checkpoint does not belong to this session', {
        sessionId: request.sessionId,
      })
    }
    return await diffManifests(store, base, head)
  }

  /**
   * Read logical retained checkpoint size grouped by persisted Session.
   * @returns per-Session manifest, file and byte counts, newest first.
   */
  @Remote('checkpointStorageBySession')
  async checkpointStorageBySession(): Promise<SessionCheckpointStorageBySessionValue> {
    const store = this.ctx.get('workspaceCheckpointStore')
    const persistence = this.ctx.get('sessionPersistence')
    if (store === undefined || persistence === undefined) {
      return { available: false, totalBytesStore: 0, sessions: [] }
    }
    const [usage, snapshots] = await Promise.all([store.usage(), persistence.list()])
    const sessions = await Promise.all(snapshots.map(async (snapshot) => {
      const manifests = await store.list(snapshot.header.id)
      if (manifests.length === 0) return undefined
      const entries = manifests.flatMap(manifest => manifest.roots.flatMap(root => root.entries))
      const files = entries.filter(entry => entry.kind === 'file')
      const timestamps = manifests.map(manifest => manifest.capturedAt)
      return {
        sessionId: snapshot.header.id,
        sessionName: snapshot.header.cwd === undefined
          ? String(snapshot.header.id)
          : basename(snapshot.header.cwd),
        manifestCount: manifests.length,
        fileCount: files.length,
        bytesTotal: files.reduce((sum, entry) => sum + (entry.size ?? 0), 0),
        oldestCapturedAt: Math.min(...timestamps),
        newestCapturedAt: Math.max(...timestamps),
      }
    }))
    return {
      available: true,
      totalBytesStore: usage.bytesTotal,
      sessions: sessions.filter(session => session !== undefined)
        .sort((left, right) => right.newestCapturedAt - left.newestCapturedAt),
    }
  }

  private workspaceMerger(): SessionWorkspaceMerger {
    const store = this.ctx.get('workspaceCheckpointStore')
    const views = this.ctx.get('workspaceBranchViews')
    if (store === undefined || views === undefined) {
      throw new RemoteError('session/merge-unavailable', 'workspace merging is unavailable', {})
    }
    return new SessionWorkspaceMerger({
      store, views,
      parentOf: async (id) => {
        const inspected = await inspectApiSession(this.ctx, id as SessionId, new AbortController().signal)
        return inspected.meta.parentSession
      },
      propose: request => proposeWorkspaceMergeText(this.ctx, request),
    })
  }

  /**
   * Capture and preview a three-way merge from a rewind branch into its parent.
   * @param request - the child Session whose branch is merged.
   * @returns the parent Session and the merge plan.
   */
  @Remote('workspaceMergePreview')
  async workspaceMergePreview(request: SessionMergePreviewRequest): Promise<SessionMergePreviewValue> {
    const preview = await this.workspaceMerger().preview(request.childSessionId)
    return { parentSessionId: preview.parentSessionId as SessionId, plan: preview.plan }
  }

  /**
   * Ask the configured model for file proposals; no workspace content is changed.
   * @param request - the child Session, the reviewed plan and the user context for the proposal.
   * @returns one proposal per conflicting file.
   */
  @Remote('workspaceMergePropose')
  async workspaceMergePropose(request: SessionMergeProposalRequest): Promise<SessionMergeProposalValue> {
    return { proposals: await this.workspaceMerger().propose(request.childSessionId, request.plan, request.context) }
  }

  /**
   * Apply only the reviewed plan and explicit approvals to the parent view.
   * @param request - the child Session, the reviewed plan and the approved conflict resolutions.
   * @returns the manifest that records the merged result.
   */
  @Remote('workspaceMergeApply')
  async workspaceMergeApply(request: SessionMergeApplyRequest): Promise<SessionMergeApplyValue> {
    return await this.workspaceMerger().apply(request.childSessionId, request.plan, request.approvedConflicts)
  }

  /**
   * Search visible Session content without resuming an Agent.
   * @param request - literal message-content query.
   * @param signal - cancellation for list and search reads.
   * @returns authorized bounded Session search results.
   */
  @Remote('search')
  search(request: SessionSearchRequest, signal: AbortSignal): Promise<SessionSearchValue> {
    return this.listState.search(request.query, signal)
  }

  /**
   * Create or idempotently adopt one ordinary Session.
   * @param request - requested identity, location, and Agent preset.
   * @returns the Session identity and resolved preset when configured.
   */
  @Remote('create')
  create(request: SessionCreateRequest): Promise<SessionCreateValue> {
    return this.commands.create(request)
  }

  /**
   * Select one Session-local model after explicitly resuming the Session.
   * @param request - Session identity and requested model selection.
   * @returns the normalized selection installed for the Session.
   */
  @Remote('selectModel')
  selectModel(request: SessionSelectModelRequest): Promise<SessionSelectModelValue> {
    return this.commands.selectModel(request)
  }

  /**
   * Describe every currently routable model for Host-generation selectors.
   * @returns provider-grouped models, the deployment default, and isolated provider failures.
   */
  @Remote('modelCatalog')
  modelCatalog(): Promise<ModelCatalog> {
    return buildModelCatalog(this.ctx)
  }

  /**
   * Report whether this deployment can hand a Session workspace path to a native desktop.
   * @returns true when the matching open operation is available.
   */
  @Remote
  canOpenWorkspacePath(): boolean {
    return this.canOpenPath()
  }

  /**
   * Describe the serving desktop for authenticated file-action routes.
   * @returns Host name, configured availability, and platform-specific file-manager behavior.
   */
  workspaceDesktop(): { name: string; available: boolean; fileManager: 'finder' | 'explorer' | 'directory' | null } {
    const fileManager = nativeFileManager()
    return { name: hostname(), available: fileManager !== null && this.canOpenPath(), fileManager }
  }

  /**
   * Open one path prepared by a Session-aware caller on the Host desktop.
   * @param request - path after best-effort Session workspace resolution.
   * @param signal - caller lifetime; abort terminates the native command.
   * @returns confirmation after the native opener accepts the path.
   * @throws RemoteError when the request is invalid, cancelled, or the opener fails.
   */
  @Remote('openWorkspacePath')
  async openWorkspacePath(
    request: SessionOpenWorkspacePathRequest,
    signal: AbortSignal,
  ): Promise<SessionOpenWorkspacePathValue> {
    if (request.path.length === 0) {
      throw new RemoteError(
        'gateway/bad-request',
        'session.openWorkspacePath requires a non-empty path',
        {},
      )
    }
    signal.throwIfAborted()
    try {
      if (request.action === 'reveal') await this.revealPath(request.path, signal)
      else await this.openPath(request.path, signal)
      return { opened: true }
    } catch (error: unknown) {
      if (signal.aborted) throw new RemoteError('gateway/cancelled', 'path open was aborted', {})
      throw new RemoteError(
        'gateway/internal',
        `path open failed: ${error instanceof Error ? error.message : String(error)}`,
        {},
      )
    }
  }

  /**
   * Rename one Session after explicitly resuming it.
   * @param request - Session identity and proposed title.
   * @returns the accepted title and durable event sequence.
   */
  @Remote('rename')
  rename(request: SessionRenameRequest): Promise<SessionRenameValue> {
    return this.commands.rename(request)
  }

  /**
   * Fork one cold-readable completed-turn prefix into a new Session.
   * @param request - source Session and optional event anchor.
   * @returns the new Session identity.
   */
  @Remote('fork')
  fork(request: SessionForkRequest): Promise<SessionForkValue> {
    return this.commands.fork(request)
  }

  /**
   * Describe what a Session would take into a project directory of its own.
   * @param request - Session to describe.
   * @returns the parent of the new directory and the files that would move or be copied.
   */
  @Remote('projectPlan')
  projectPlan(request: SessionProjectPlanRequest): Promise<SessionProjectPlanValue> {
    return this.commands.projects.plan(request)
  }

  /**
   * Continue a Session in a new directory beside its current one, with its own Workspace.
   * The source Session is not archived or changed.
   * @param request - Session and folder name.
   * @returns the new Session, its directory, and the originals that stayed behind.
   */
  @Remote('turnIntoProject')
  turnIntoProject(request: SessionProjectRequest): Promise<SessionProjectValue> {
    return this.commands.projects.create(request)
  }

  /**
   * Refuse a move that {@link turnIntoProject} would refuse, while the Session's own Agent is still working.
   * @param request - Session and folder name.
   * @returns the directory the move would create.
   */
  checkProject(request: SessionProjectRequest): Promise<{ readonly path: string }> {
    return this.commands.projects.check(request)
  }

  /**
   * Restore chosen files to the state they had when one completed Turn started.
   * @param request - Session, Turn, and files to restore.
   * @returns per-file outcome; files in `failed` were left unchanged.
   */
  @Remote('revertFiles')
  revertFiles(request: SessionRevertFilesRequest): Promise<SessionRevertFilesValue> {
    return this.commands.revertFiles(request)
  }

  /**
   * Read everything one of the Session's background jobs has printed, without
   * moving the model's read cursor on it. The Session store's text filters
   * apply to the whole retained output, so a value that arrived in two chunks
   * is recognized.
   * @param request - the Session and job to look at.
   * @returns the job, its retained output, and how much older output was dropped.
   * @throws RemoteError when the Session is not live or the job is not its own.
   */
  @Remote('jobOutput')
  jobOutput(request: SessionJobRequest): Promise<SessionJobOutputValue> {
    const { jobs, agent } = this.jobsOf(request)
    try {
      const peek = jobs.peek(request.jobId, agent)
      return Promise.resolve({ job: jobViewOf(peek.snapshot), text: this.ctx.sessions.filteredText(peek.text), omitted: peek.omitted })
    } catch (error) {
      throw jobUnavailable(request, error)
    }
  }

  /**
   * Ask one of the Session's background jobs to stop.
   * @param request - the Session and job to stop.
   * @returns whether the stop was requested or the job had already settled.
   * @throws RemoteError when the Session is not live or the job is not its own.
   */
  @Remote('jobKill')
  jobKill(request: SessionJobRequest): Promise<SessionJobKillValue> {
    const { jobs, agent } = this.jobsOf(request)
    try {
      return Promise.resolve({ outcome: jobs.kill(request.jobId, agent, 'stopped from the web UI') })
    } catch (error) {
      throw jobUnavailable(request, error)
    }
  }

  /**
   * Open an interactive terminal for the person at the UI, in the workspace of
   * the Session, or reattach to a live one. It is the own shell of the user:
   * full access, outside the sandbox policy of the Agent.
   * @param request - Session, optional terminal to reattach to, and the viewer size.
   * @returns the terminal id and its working directory.
   * @throws RemoteError when the Session has no workspace directory or no terminal provider exists.
   */
  @Remote('terminalOpen')
  async terminalOpen(request: SessionTerminalOpenRequest): Promise<SessionTerminalOpenValue> {
    try {
      const cwd = (await this.inspect(request.sessionId)).meta.cwd
      if (cwd === undefined) throw new UserTerminalError('this session has no workspace directory')
      return await this.terminals.open(request.sessionId, cwd, request.terminalId, request.cols, request.rows)
    } catch (error) {
      throw terminalUnavailable(request.sessionId, error)
    }
  }

  /**
   * Follow one terminal: its retained output first, then live output, then its exit.
   * @param request - the terminal to follow.
   * @param signal - cancellation owned by the Remote stream carrier.
   * @returns data frames and a final exit frame.
   */
  @Remote({ mode: 'stream' })
  terminalStream(request: SessionTerminalRef, signal: AbortSignal): AsyncIterable<SessionTerminalFrame> {
    return this.terminals.stream(request.sessionId, request.terminalId, signal)
  }

  /**
   * Type into a terminal.
   * @param request - the terminal and the raw input.
   */
  @Remote('terminalWrite')
  async terminalWrite(request: SessionTerminalWriteRequest): Promise<void> {
    try {
      await this.terminals.write(request.sessionId, request.terminalId, request.data)
    } catch (error) {
      throw terminalUnavailable(request.sessionId, error)
    }
  }

  /**
   * Resize a terminal to its viewer.
   * @param request - the terminal and its new size.
   */
  @Remote('terminalResize')
  terminalResize(request: SessionTerminalResizeRequest): Promise<void> {
    try {
      this.terminals.resize(request.sessionId, request.terminalId, request.cols, request.rows)
      return Promise.resolve()
    } catch (error) {
      throw terminalUnavailable(request.sessionId, error)
    }
  }

  /**
   * Close a terminal and everything running in it.
   * @param request - the terminal to close; an unknown one is already closed.
   */
  @Remote('terminalClose')
  async terminalClose(request: SessionTerminalRef): Promise<void> {
    await this.terminals.close(request.sessionId, request.terminalId)
  }

  /**
   * List the terminals a Session currently keeps, so a returning page can reattach.
   * @param request - the Session.
   * @returns the live terminal ids, oldest first.
   */
  @Remote('terminalList')
  terminalList(request: { readonly sessionId: SessionId }): Promise<SessionTerminalListValue> {
    return Promise.resolve({ terminalIds: this.terminals.list(request.sessionId) })
  }

  /** The job registry and the live Agent a job request is checked against. */
  private jobsOf(request: SessionJobRequest) {
    const jobs = this.ctx.get('jobs')
    const agent = this.ctx.agents.get(request.sessionId)
    if (jobs === undefined || agent === undefined) throw jobUnavailable(request, new Error('no live background jobs for this session'))
    return { jobs, agent }
  }

  /**
   * Restore one in-place Session's workspace from its change journal.
   * @param request - Session, lowest turn to undo, and the dry-run, force, partial, and allow-limited switches.
   * @returns the restored and removed files, the conflicts left untouched, and the skipped count.
   */
  @Remote('undoTurns')
  undoTurns(request: SessionUndoTurnsRequest): Promise<SessionUndoTurnsValue> {
    return this.commands.undoTurns(request)
  }

  /**
   * Reapply what the newest undone turn left, clearing its marker.
   * @param request - Session whose last undo to reverse.
   * @returns the reapplied files and the restoration the redo registered.
   */
  @Remote('redoTurns')
  redoTurns(request: SessionUndoTurnsRequest): Promise<SessionUndoTurnsValue> {
    return this.commands.redoTurns(request)
  }

  /**
   * Read one Session's restoration timeline: its turns with their undo markers,
   * and every restoration an undo or redo registered.
   * @param request - Session whose timeline to read.
   * @returns the turns and restorations, oldest first.
   */
  @Remote('undoTimeline')
  undoTimeline(request: SessionUndoTurnsRequest): Promise<SessionUndoTimelineValue> {
    return this.commands.undoTimeline(request)
  }

  /**
   * Admit one prompt after explicitly resuming its Session.
   * @param request - Session identity, prompt content, source metadata, and delivery mode.
   * @param signal - caller cancellation before prompt admission begins.
   * @returns acknowledgement that the Agent accepted the prompt.
   */
  @Remote('prompt')
  prompt(request: SessionPromptRequest, signal: AbortSignal): Promise<SessionPromptValue> {
    signal.throwIfAborted()
    return this.commands.prompt(request)
  }

  /**
   * Admit one text prompt and await the response for the turn carrying its durable rpcId.
   * @param request - the Session, the prompt text and an optional wait limit.
   * @param signal - aborts the wait when the caller goes away.
   * @returns the turn number, the response text and whether the turn can be rewound.
   */
  @Remote('testPrompt')
  async testPrompt(
    request: SessionPromptTestRequest,
    signal: AbortSignal,
  ): Promise<SessionPromptTestValue> {
    signal.throwIfAborted()
    const timeoutMs = request.timeoutMs ?? 30_000
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
      throw new RemoteError('gateway/bad-request', 'timeoutMs must be between 1 and 300000', {})
    }
    const requestId = randomUUID() as SessionRequestId
    const waiter = new SessionPromptTurnWaiter(request.sessionId, requestId, timeoutMs)
    this.promptWaiters.add(waiter)
    void waiter.result.then(
      () => { this.promptWaiters.delete(waiter) },
      () => { this.promptWaiters.delete(waiter) },
    )
    const cancel = () => {
      waiter.dispose(new RemoteError(
        'gateway/cancelled', 'session test prompt was cancelled', {},
      ))
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const admission = this.commands.prompt({
        requestId,
        sessionId: request.sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: request.prompt }],
      })
      await Promise.race([admission, waiter.result])
      signal.throwIfAborted()
      return await waiter.result
    } catch (error: unknown) {
      waiter.dispose(error)
      throw error
    } finally {
      signal.removeEventListener('abort', cancel)
      this.promptWaiters.delete(waiter)
    }
  }

  /**
   * Read one image proven reachable from the addressed Session log.
   * @param request - Session and attachment identities used for authorization.
   * @returns the durable attachment reference and base64-encoded bytes.
   */
  @Remote('attachment')
  attachment(request: SessionAttachmentRequest): Promise<SessionAttachmentValue> {
    return this.commands.attachment(request)
  }

  /**
   * Mutate one still-pending queue occurrence on a live Agent.
   * @param request - Session, queue item, and requested mutation.
   * @returns acknowledgement that the queue mutation was applied.
   */
  @Remote('updateQueue')
  updateQueue(request: SessionUpdateQueueRequest): SessionUpdateQueueValue {
    return this.commands.updateQueue(request)
  }

  /**
   * Cancel one active Agent turn without dropping its pending inbox.
   * @param request - Session whose active Agent turn is cancelled.
   * @returns acknowledgement that cancellation was requested.
   */
  @Remote('cancel')
  cancel(request: SessionCancelRequest): SessionCancelValue {
    return this.commands.cancel(request)
  }

  /**
   * Read one cold-safe, message-aligned Session history page.
   * @param request - durable address, backward cursor, and page budget.
   * @param signal - cancellation for persistence reads.
   * @returns one chronological page.
   */
  @Remote('page')
  page(request: SessionPageRequest, signal: AbortSignal): Promise<SessionPage> {
    return this.history.page(request, signal)
  }

  /**
   * Follow one Session log from its opening or resume cursor.
   * @param request - durable address and last committed sequence already held by the caller.
   * @param signal - cancellation owned by the Remote stream carrier.
   * @returns a complete opening snapshot followed by gap-free durable event
   *   frames and optional cursorless assistant-stream frames.
   */
  @Remote({ mode: 'stream' })
  follow(request: SessionFollowRequest, signal: AbortSignal): AsyncIterable<SessionFollowFrame> {
    return this.history.follow(request, signal)
  }

  /**
   * Stream a complete live-control baseline followed by replacement frames.
   * @param signal - cancellation owned by the Remote stream carrier.
   * @returns one complete baseline followed by live replacement frames.
   */
  @Remote({ mode: 'stream' })
  control(signal: AbortSignal): AsyncIterable<SessionControlFrame> {
    return this.controlState.control(signal)
  }

}

export { buildModelCatalog }
export default SessionController

/** The refusal for a job the Session cannot see: unknown, another Session's, or no live Agent. */
function jobUnavailable(request: SessionJobRequest, error: unknown): RemoteError {
  return new RemoteError('session/job-unavailable', error instanceof Error ? error.message : String(error), {
    sessionId: request.sessionId,
    jobId: request.jobId,
  })
}

/** The refusal for a terminal the Session cannot open or reach. */
function terminalUnavailable(sessionId: SessionId, error: unknown): RemoteError {
  const reason = error instanceof Error ? error.message : String(error)
  return new RemoteError('session/terminal-unavailable', reason, { sessionId, reason })
}
