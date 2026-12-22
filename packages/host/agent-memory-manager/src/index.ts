/**
 * Remote service behind the Memory settings section: lists workspaces to pick
 * a scope from, then lists, remembers, and forgets that workspace's durable
 * `ctx.agentMemory` entries. A thin Settings-facing face over the model-facing
 * store — it changes no behavior of `memory_remember`/`memory_list`/`memory_forget`.
 * @module @eddym06/traceagent-host-agent-memory-manager
 */

import type { Context } from '@eddym06/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import type {} from '@eddym06/traceagent-agent-memory'
import {
  MemoryCapacityError, MemoryEntryNotFoundError, MemoryTextInvalidError,
  PROFILE_DIMENSIONS, profileEnabled, readProfile, setProfileEnabled, setProfileTrait,
} from '@eddym06/traceagent-agent-memory'
import type { Workspace, WorkspaceId } from '@eddym06/traceagent-workspace'
import { WorkspaceId as brandWorkspaceId } from '@eddym06/traceagent-workspace'
import type {
  AgentMemoryEntryRow, AgentMemoryForgetInput, AgentMemoryForgetResult,
  AgentMemoryRememberInput, AgentMemoryRememberResult, AgentMemoryWorkspaceInput, AgentMemoryWorkspaceRow,
  UserProfileEnabledInput, UserProfileTraitInput, UserProfileView,
} from './types.ts'

export type * from './types.ts'

function workspaceNotFound(workspaceId: string): RemoteError<'workspace/not-found'> {
  return new RemoteError(
    'workspace/not-found',
    `Workspace "${workspaceId}" not found`,
    { workspaceId: brandWorkspaceId(workspaceId) },
  )
}

/** Remote-only service listing workspaces and proxying their `ctx.agentMemory` entries. */
export class AgentMemoryManagerGateway extends TypertRemoteService {
  static inject = ['agentMemory', 'workspaceRegistry']

  constructor(ctx: Context) {
    super(ctx, 'agentMemoryManager')
  }

  private requireWorkspace(workspaceId: string): Workspace {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId as WorkspaceId)
    if (workspace === undefined) throw workspaceNotFound(workspaceId)
    return workspace
  }

  private profileView(): UserProfileView {
    const store = this.ctx.agentMemory
    return { enabled: profileEnabled(store), traits: readProfile(store), dimensions: [...PROFILE_DIMENSIONS] }
  }

  /**
   * Read the user profile.
   * @returns what is recorded and whether it is in use.
   */
  @Remote('getProfile')
  getProfile(): Promise<UserProfileView> {
    return Promise.resolve(this.profileView())
  }

  /**
   * Correct or remove one dimension of the profile.
   * @param input - the dimension and its new text.
   * @returns the profile after the change.
   */
  @Remote('setProfileTrait')
  async setProfileTrait(input: UserProfileTraitInput): Promise<UserProfileView> {
    const dimension = PROFILE_DIMENSIONS.find(candidate => candidate === input.dimension)
    if (dimension !== undefined) await setProfileTrait(this.ctx.agentMemory, dimension, input.value)
    return this.profileView()
  }

  /**
   * Switch the profile on or off.
   * @param input - the new state.
   * @returns the profile after the change.
   */
  @Remote('setProfileEnabled')
  async setProfileEnabled(input: UserProfileEnabledInput): Promise<UserProfileView> {
    await setProfileEnabled(this.ctx.agentMemory, input.enabled)
    return this.profileView()
  }

  /**
   * List every registered workspace, in registry display order, as memory-scope candidates.
   * @returns the workspace rows the Settings UI offers as scopes.
   */
  @Remote('listWorkspaces')
  listWorkspaces(): Promise<AgentMemoryWorkspaceRow[]> {
    return Promise.resolve(this.ctx.workspaceRegistry.list().map(workspace => ({ id: workspace.id, title: workspace.title })))
  }

  /**
   * List one workspace's durable memory entries, most recently updated first.
   * @param input - the workspace to read.
   * @returns the workspace's entries, or the `workspace/not-found` refusal.
   */
  @Remote('listEntries')
  listEntries(input: AgentMemoryWorkspaceInput): Promise<AgentMemoryEntryRow[]> {
    // A Remote answers a refusal by rejecting; resolving the work inside the
    // promise keeps a synchronous throw from escaping the call.
    return Promise.resolve().then(() => {
      const workspace = this.requireWorkspace(input.workspaceId)
      return this.ctx.agentMemory.list(workspace.path)
    })
  }

  /**
   * Create or overwrite one entry in a workspace's memory.
   * @param input - the workspace, text, and optional existing entry id to overwrite.
   * @returns the stored entry, or a stable failure reason.
   */
  @Remote('rememberEntry')
  async rememberEntry(input: AgentMemoryRememberInput): Promise<AgentMemoryRememberResult> {
    const workspace = this.requireWorkspace(input.workspaceId)
    try {
      const entry = await this.ctx.agentMemory.remember(workspace.path, input.text, input.id)
      return { ok: true, entry }
    } catch (error) {
      if (
        error instanceof MemoryTextInvalidError
        || error instanceof MemoryEntryNotFoundError
        || error instanceof MemoryCapacityError
      ) return { ok: false, error: error.message }
      throw error
    }
  }

  /**
   * Delete one entry from a workspace's memory. Idempotent: an unknown id
   * reports `deleted: false` rather than a refusal.
   * @param input - the workspace and entry id to remove.
   * @returns whether an entry was actually deleted.
   */
  @Remote('forgetEntry')
  async forgetEntry(input: AgentMemoryForgetInput): Promise<AgentMemoryForgetResult> {
    const workspace = this.requireWorkspace(input.workspaceId)
    return { deleted: await this.ctx.agentMemory.forget(workspace.path, input.id) }
  }
}

export default AgentMemoryManagerGateway
