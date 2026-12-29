/** Continuation of a conversation in a new project directory beside the one it shares with others. */

import { lstat, mkdir, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Context } from '@eddym06/cordis'
import type { Agent } from '@eddym06/traceagent-agent'
import { boundContextSummary, createUserMessage } from '@eddym06/traceagent-llm'
import type { SessionId } from '@eddym06/traceagent-session'
import type { SessionObservation, SessionLineageNode } from '@eddym06/traceagent-session-query'
import { RemoteError } from '@eddym06/traceagent-typert-protocol'
import type { Workspace } from '@eddym06/traceagent-workspace'
import type { ChangeJournal } from '@eddym06/traceagent-workspace-change-journal'
import { copyProjectFiles, projectFiles, projectFolderName, removeOriginals } from './project-files.ts'
import type { ProjectFiles } from './project-files.ts'
import type {
  SessionProjectPlanRequest, SessionProjectPlanValue, SessionProjectRequest, SessionProjectValue,
} from './types.ts'

declare module '@eddym06/cordis' {
  interface Context {
    /** Durable record of the files each in-place Session changed. */
    workspaceChangeJournal: ChangeJournal
  }
}

/** Session operations the command borrows from the owner of forks. */
export interface ProjectSessionOperations {
  /** Observe the source, mapping a missing Session to its Remote error. */
  readonly observe: (sessionId: SessionId) => Promise<SessionObservation>
  /** Create a child holding the source's completed turns, working in another directory. */
  readonly continueIn: (source: SessionObservation, workspace: Workspace) => Promise<Agent>
  /** Whether an Agent is idle with nothing queued. */
  readonly isQuiet: (agent: Agent) => boolean
}

interface Located {
  readonly root: string
  /** The conversation and every subagent below it. */
  readonly sessionIds: readonly SessionId[]
  readonly files: ProjectFiles
}

/** Implements the two project calls of the Session Controller. */
export class SessionProjects {
  /**
   * @param ctx - Host context carrying Sessions, Workspaces, and the optional change journal.
   * @param sessions - fork primitives shared with the Session commands.
   */
  constructor(private readonly ctx: Context, private readonly sessions: ProjectSessionOperations) {}

  /**
   * Describe what a move would take, without changing anything.
   * @param request - Session to describe.
   * @returns the parent of the new directory and the attributed files.
   */
  async plan(request: SessionProjectPlanRequest): Promise<SessionProjectPlanValue> {
    using source = await this.sessions.observe(request.sessionId)
    const { root, files } = await this.locate(source)
    return { parent: dirname(root), ...files }
  }

  /**
   * Refuse a move that `create` would refuse, before the calling Agent ends its Turn.
   * Its own Turn is not a refusal; its background jobs and its subagents' work are.
   * @param request - Session and folder name.
   * @returns the directory `create` would make.
   */
  async check(request: SessionProjectRequest): Promise<{ readonly path: string }> {
    const name = this.requireName(request)
    using source = await this.sessions.observe(request.sessionId)
    const { root, sessionIds } = await this.locate(source)
    this.requireQuiet(sessionIds, request.sessionId)
    const path = join(dirname(root), name)
    if (await lstat(path).then(() => true, () => false)) throw this.taken(path)
    return { path }
  }

  /**
   * Create the directory, bring the files, and continue the conversation there.
   * The originals go last, so a failure before that point leaves the shared directory as it was.
   * @param request - Session and folder name.
   * @returns the new Session, its directory, and the originals that stayed.
   */
  async create(request: SessionProjectRequest): Promise<SessionProjectValue> {
    const name = this.requireName(request)
    using source = await this.sessions.observe(request.sessionId)
    const { root, sessionIds, files } = await this.locate(source)
    this.requireQuiet(sessionIds)
    const path = join(dirname(root), name)
    try {
      await mkdir(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw this.taken(path)
      throw new RemoteError('gateway/internal', `cannot create "${path}": ${String(error)}`, {})
    }
    let workspace: Workspace | undefined
    let copied
    let agent: Agent
    try {
      copied = await copyProjectFiles(root, path, [...files.own, ...files.shared])
      workspace = await this.ctx.workspaceRegistry.create(path, name)
      agent = await this.sessions.continueIn(source, workspace)
    } catch (error) {
      if (workspace !== undefined) await this.ctx.workspaceRegistry.delete(workspace.id)
      // This call created the directory, and every file in it is a copy.
      await rm(path, { recursive: true, force: true })
      throw error
    }
    try {
      await workspace.attachSession(agent.id)
    } catch (error) {
      throw new RemoteError(
        'session/workspace-attach-failed',
        `session "${agent.id}" continues in "${path}" but could not attach to its workspace: ${String(error)}`,
        { sessionId: agent.id, workspaceId: workspace.id },
      )
    }
    agent.inject(createUserMessage({
      content: [{ type: 'text', text: movedNotice(root, workspace.path) }],
      source: {
        kind: 'plugin', plugin: 'session-controller', form: 'notice',
        summary: boundContextSummary(`Working directory: ${basename(workspace.path)}`),
      },
    }))
    const own = new Set(files.own)
    // A turn started meanwhile may still be using the originals.
    const left = this.busy(sessionIds)
      ? [...files.own]
      : await removeOriginals(root, copied.filter(file => own.has(file.path)))
    return { sessionId: agent.id, path: workspace.path, left }
  }

  /** Find the directory and the files of a conversation, refusing one that cannot move. */
  private async locate(source: SessionObservation): Promise<Located> {
    const { id, cwd: root, origin } = source.header
    const refuse = (reason: 'no-folder' | 'subagent' | 'isolated-copy'): never => {
      throw new RemoteError('session/project-unavailable', `session "${id}" cannot become a project: ${reason}`, {
        sessionId: id, reason,
      })
    }
    if (origin === 'subagent') return refuse('subagent')
    if (root === undefined || dirname(root) === root) return refuse('no-folder')
    // Its files are in a private copy of the directory, which the journal does not describe.
    if (await this.ctx.get('workspaceBranchViews')?.get(id) !== undefined) return refuse('isolated-copy')
    const { descendants } = await this.ctx.sessionQuery.traceSession(id)
    const sessionIds = [id, ...subagentIds(descendants)]
    const journal = this.ctx.get('workspaceChangeJournal')
    if (journal === undefined) return { root, sessionIds, files: { own: [], shared: [], incomplete: true } }
    const others = (await this.ctx.sessionQuery.listSessions())
      .filter(({ header }) => header.cwd === root && !sessionIds.includes(header.id))
      .map(({ header }) => header.id)
    return { root, sessionIds, files: await projectFiles(journal, root, sessionIds, others) }
  }

  private requireName(request: SessionProjectRequest): string {
    const name = projectFolderName(request.name)
    if (name !== undefined) return name
    throw new RemoteError('session/project-name-invalid', 'the name cannot be used as a folder', { name: request.name })
  }

  private taken(path: string) {
    return new RemoteError('session/project-exists', `"${path}" already exists`, { path })
  }

  private requireQuiet(sessionIds: readonly SessionId[], working?: SessionId): void {
    if (!this.busy(sessionIds, working)) return
    throw new RemoteError(
      'session/agent-busy', 'wait for the agent and its background jobs before moving the conversation', { reason: 'busy' },
    )
  }

  /** @param working - Session whose own Turn does not count. */
  private busy(sessionIds: readonly SessionId[], working?: SessionId): boolean {
    const jobs = this.ctx.get('jobs')
    return sessionIds.some((sessionId) => {
      const agent = this.ctx.agents.get(sessionId)
      return agent !== undefined && ((sessionId !== working && !this.sessions.isQuiet(agent))
        || jobs?.list(agent).some(job => job.ownerSession === sessionId && job.status === 'running') === true)
    })
  }
}

function subagentIds(nodes: readonly SessionLineageNode[]): SessionId[] {
  return nodes.filter(node => node.session.header.origin === 'subagent')
    .flatMap(node => [node.session.header.id, ...subagentIds(node.descendants)])
}

function movedNotice(from: string, to: string): string {
  return `This conversation became a project. The working directory is now ${to}, and the files this `
    + `conversation made were moved there from ${from}. Paths in earlier messages that start with ${from} refer to the `
    + 'old location: use the same relative path in the new directory. Dependencies and other generated files stayed '
    + 'there. Install the ones this project needs in its own directory, never in the old one: with the package manager '
    + 'it already uses, or else one that keeps a single copy on disk for all projects, such as pnpm or uv.'
}
