/** Workspace archive and directory UI capability. */

import { Service, type Context } from '@eddym06/cordis'
import type { ClientRemote, DirectoryListing, RemoteFailure } from '@eddym06/traceagent-api-remotes/client'
import type {
  ISessions,
  SessionListState,
} from '@eddym06/traceagent-api-session-controller/client'
import type {
  IWorkspaces, WorkspaceId, WorkspaceSnapshot, WorkspaceView,
} from '@eddym06/traceagent-api-workspace-controller/client'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {} from '@eddym06/traceagent-client-ui-layout/client'

/** Workspace archive and directory operations consumed by Client UI domains. */
export interface UiWorkspace {
  /**
   * Select a Session and show its Conversation as one UI navigation action.
   * @param sessionId - listed or retained Session to display.
   */
  openSession(sessionId: SessionId): void
  /**
   * Connect a Workspace and open its Session unless a later navigation supersedes it.
   * @param workspaceId - target Workspace.
   * @param beforeOpen - optional synchronous preparation for the selected Session, skipped after supersession.
   * @returns completion; a superseded request may create a Session but does not open it.
   */
  openWorkspace(workspaceId: WorkspaceId, beforeOpen?: (sessionId: SessionId) => void): Promise<void>
  /**
   * Fork a Session and open the child unless a later navigation supersedes it.
   * @param sessionId - source Session.
   * @returns completion; a superseded request leaves its child available without selecting it.
   */
  forkSession(sessionId: SessionId): Promise<void>
  /**
   * Continue a Session in a new project folder, open it there unless a later navigation supersedes it, and
   * archive the source, whose whole conversation the new Session holds.
   * @param sessionId - source Session.
   * @param name - folder and Workspace name.
   * @returns completion; an archive failure leaves both Sessions listed.
   */
  turnIntoProject(sessionId: SessionId, name: string): Promise<void>
  /**
   * Resolve the reusable or newly created blank Session for a Workspace.
   * @param workspaceId - target Workspace.
   * @returns a Session already addressable through the Session Controller.
   */
  connectWorkspace(workspaceId: WorkspaceId): Promise<SessionId>
  /**
   * Start a New Session flow and navigate to its Session.
   * @param workspaceId - explicit target; absent inherits the current or most recent Workspace, then the quick-start one.
   */
  startSession(workspaceId?: WorkspaceId): void
  /**
   * Resolve the Host's quick-start Workspace, registering it under the current language's title on first use.
   * @returns the quick-start Workspace.
   */
  quickStart(): Promise<WorkspaceView>
  /**
   * Archive a Session and clear it when it is the current selection.
   * @param sessionId - Session to archive.
   */
  archiveSession(sessionId: SessionId): Promise<void>
  /**
   * Open the Host-native directory picker.
   * @param signal - aborting closes the chooser and rejects.
   * @returns the selected directory, or null when cancelled.
   */
  pickDirectory(signal?: AbortSignal): Promise<string | null>
  /**
   * List one Host directory level.
   * @param path - directory path; absent selects the Host home.
   * @param signal - cancellation for a superseded scan.
   * @returns directory entries and breadcrumb ancestry.
   */
  listDirectory(path?: string, signal?: AbortSignal): Promise<DirectoryListing>
  /**
   * Create a child directory.
   * @param path - existing parent directory.
   * @param name - child directory name.
   * @returns created absolute path.
   */
  createDirectory(path: string, name: string): Promise<string>
}

declare module '@eddym06/cordis' {
  interface Context {
    /** Cross-Controller Workspace navigation and directory UI capability. */
    uiWorkspace: UiWorkspace
  }
}

/** Structured directory failure exposed to directory UI consumers. */
export class DirectoryBrowseError extends Error {
  override readonly name = 'DirectoryBrowseError'

  /** @param rpcError - Host directory business failure. */
  constructor(readonly rpcError: RemoteFailure) {
    super(`directory browse failed: ${rpcError.code}: ${rpcError.message}`)
  }
}

/** Implements Workspace archive and directory UI operations. */
class UiWorkspaceService extends Service implements UiWorkspace {
  private readonly connecting = new Map<WorkspaceId, Promise<SessionId>>()
  private readonly lifetime = new AbortController()
  /** Archived selection that was cleared, until another Session is selected. */
  private cleared: SessionId | undefined

  /**
   * @param ctx - Client root Context.
   * @param directoryPicker - the directory-picking Remote namespace.
   * @param workspaces - pure Workspace Controller.
   * @param sessions - pure Session Controller.
   * @param quickStartTitle - localized title for a quick-start Workspace registered by this Client.
   */
  constructor(
    ctx: Context,
    private readonly directoryPicker: ClientRemote['directoryPicker'],
    private readonly workspaces: IWorkspaces,
    private readonly sessions: ISessions,
    private readonly quickStartTitle: () => string,
  ) {
    super(ctx, 'uiWorkspace')
    ctx.effect(() => this.watchNavigation(), 'ui-workspace: Workspace navigation policy')
  }

  async connectWorkspace(workspaceId: WorkspaceId): Promise<SessionId> {
    const workspace = this.workspaces.list.getSnapshot().items
      .find(item => item.workspaceId === workspaceId)
    if (workspace === undefined) {
      throw new Error(`uiWorkspace.connectWorkspace: unknown workspace ${workspaceId}`)
    }
    const inflight = this.connecting.get(workspaceId)
    if (inflight !== undefined) return inflight

    const archived = this.workspaces.list.getSnapshot().archivedSessionIds
    const sessions = this.sessions.list.getSnapshot()
    for (const id of sessions.ids) {
      const summary = sessions.byId[id]
      if (summary !== undefined && summary.blank && summary.cwd === workspace.path
        && workspace.sessionIds.includes(summary.id)
        && !archived.includes(summary.id)) return summary.id
    }

    const attempt = this.sessions.create({ workspaceId })
      .finally(() => { this.connecting.delete(workspaceId) })
    this.connecting.set(workspaceId, attempt)
    return attempt
  }

  openSession(sessionId: SessionId): void {
    this.sessions.open(sessionId)
    this.ctx.layout.selectPanel(null)
  }

  async openWorkspace(workspaceId: WorkspaceId, beforeOpen?: (sessionId: SessionId) => void): Promise<void> {
    const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal])
    const isCurrent = (): boolean => !navigation.aborted
    const sessionId = await this.connectWorkspace(workspaceId)
    if (!isCurrent()) return
    beforeOpen?.(sessionId)
    if (isCurrent()) this.openSession(sessionId)
  }

  async forkSession(sessionId: SessionId): Promise<void> {
    const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal])
    const childId = await this.sessions.fork({ sessionId, increaseTitle: true })
    if (!navigation.aborted) this.openSession(childId)
  }

  async turnIntoProject(sessionId: SessionId, name: string): Promise<void> {
    const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal])
    const project = await this.sessions.turnIntoProject({ sessionId, name })
    // The new Session opens first: archiving the current one would clear the selection.
    if (!navigation.aborted) this.openSession(project.sessionId)
    try {
      await this.archiveSession(sessionId)
    } catch (reason) {
      console.warn('archiving the moved session failed:', reason)
    }
  }

  startSession(workspaceId?: WorkspaceId): void {
    const workspace = this.workspaces.list.getSnapshot()
    const sessions = this.sessions.list.getSnapshot()
    const current = sessions.current
    const currentWorkspaceId = current === undefined
      ? undefined
      : workspace.items.find(item => item.sessionIds.includes(current))?.workspaceId
    const recent = workspace.phase === 'ready' && sessions.phase === 'ready'
      ? recentWorkspace(workspace.items, sessions.byId)
      : undefined
    const target = workspaceId ?? currentWorkspaceId ?? recent
    if (target === undefined && !offersQuickStart(workspace)) {
      this.sessions.clear()
      this.ctx.layout.selectPanel(null)
      return
    }
    void (target === undefined ? this.openQuickStart() : this.openWorkspace(target)).catch(
      (reason: unknown) => { console.warn('new session failed:', reason) },
    )
  }

  quickStart(): Promise<WorkspaceView> {
    return this.workspaces.quickStart(this.quickStartTitle())
  }

  private async openQuickStart(): Promise<void> {
    const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal])
    const { workspaceId } = await this.quickStart()
    if (!navigation.aborted) await this.openWorkspace(workspaceId)
  }

  async archiveSession(sessionId: SessionId): Promise<void> {
    await this.workspaces.archiveSession(sessionId)
  }

  async pickDirectory(signal?: AbortSignal): Promise<string | null> {
    const result = await this.directoryPicker.pick(signal)
    if (!result.ok) throw new Error(`directory picker failed: ${result.error.message}`)
    return result.value
  }

  async listDirectory(path?: string, signal?: AbortSignal): Promise<DirectoryListing> {
    const result = await this.directoryPicker.list(path, signal)
    if (!result.ok) throw new DirectoryBrowseError(result.error)
    return result.value
  }

  async createDirectory(path: string, name: string): Promise<string> {
    const result = await this.directoryPicker.createDirectory(path, name)
    if (!result.ok) throw new DirectoryBrowseError(result.error)
    return result.value
  }

  private watchNavigation(): () => void {
    let initial: 'waiting' | 'connecting' | 'done' = 'waiting'
    let failures = 0
    const reconcile = (): void => {
      if (this.lifetime.signal.aborted) return
      if (this.leaveArchivedCurrent()) return
      if (initial !== 'waiting') return
      const workspace = this.workspaces.list.getSnapshot()
      const sessions = this.sessions.list.getSnapshot()
      if (workspace.phase !== 'ready' || sessions.phase !== 'ready') return
      if (sessions.current !== undefined) {
        initial = 'done'
        return
      }
      const target = recentWorkspace(workspace.items, sessions.byId)
      if (target === undefined && !offersQuickStart(workspace)) {
        initial = 'done'
        return
      }
      initial = 'connecting'
      const connected = target === undefined
        ? this.quickStart().then(({ workspaceId }) => this.connectWorkspace(workspaceId))
        : this.connectWorkspace(target)
      void connected.then(
        (sessionId) => {
          if (this.lifetime.signal.aborted) return
          if (this.sessions.list.getSnapshot().current === undefined) {
            this.sessions.open(sessionId)
          }
          initial = 'done'
        },
        (reason: unknown) => {
          if (this.lifetime.signal.aborted) return
          // A failed attempt can leave a session behind (its attach step failed), and that session's
          // arrival re-runs this policy; without a cap every retry would create one more session.
          failures += 1
          initial = failures >= MAX_INITIAL_ATTEMPTS ? 'done' : 'waiting'
          console.warn('initial workspace selection failed:', reason)
        },
      )
    }
    const disposeWorkspaces = this.workspaces.list.subscribe(reconcile)
    const disposeSessions = this.sessions.list.subscribe(reconcile)
    reconcile()
    return () => {
      this.lifetime.abort()
      disposeSessions()
      disposeWorkspaces()
    }
  }

  /**
   * Leave an archived selection: for the project it continues in, or for no Session.
   * The list and the archive set arrive separately, so the project may be listed after the clearing.
   * @returns true when the selection changed.
   */
  private leaveArchivedCurrent(): boolean {
    const { current, ids, byId } = this.sessions.list.getSnapshot()
    const { archivedSessionIds } = this.workspaces.list.getSnapshot()
    if (current !== undefined && !archivedSessionIds.includes(current)) this.cleared = undefined
    const left = current !== undefined && archivedSessionIds.includes(current) ? current : this.cleared
    if (left === undefined) return false
    const source = byId[left]
    const project = source === undefined ? undefined : ids.find((id) => {
      const summary = byId[id]
      return summary?.parentId === left && summary.origin !== 'subagent' && summary.cwd !== source.cwd
        && !archivedSessionIds.includes(id)
    })
    if (project !== undefined) {
      this.cleared = undefined
      this.sessions.open(project)
      return true
    }
    if (current === undefined) return false
    this.cleared = current
    this.sessions.clear()
    return true
  }

}

/** Automatic attempts to open the initial workspace before the user has to choose one. */
const MAX_INITIAL_ATTEMPTS = 3

/** Quick start replaces a missing choice only: a listed Workspace always wins. */
function offersQuickStart(workspaces: WorkspaceSnapshot): boolean {
  return workspaces.items.length === 0 && workspaces.quickStartPath !== undefined
}

/** Stable tie-breaking follows Host Workspace order. */
function recentWorkspace(
  workspaces: readonly WorkspaceView[],
  sessions: SessionListState['byId'],
): WorkspaceId | undefined {
  let selected: WorkspaceId | undefined
  let selectedTime = Number.NEGATIVE_INFINITY
  for (const workspace of workspaces) {
    let latest = Number.NEGATIVE_INFINITY
    for (const sessionId of workspace.sessionIds) {
      const session = sessions[sessionId]
      if (session !== undefined) latest = Math.max(latest, session.updatedAt)
    }
    if (latest === Number.NEGATIVE_INFINITY) latest = Date.parse(workspace.createdAt)
    if (selected === undefined || latest > selectedTime) {
      selected = workspace.workspaceId
      selectedTime = latest
    }
  }
  return selected
}

export { UiWorkspaceService }
