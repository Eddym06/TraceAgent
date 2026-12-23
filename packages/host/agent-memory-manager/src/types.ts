/** Wire types of the `agentMemoryManager` Remote: workspace-scoped memory entries for the Settings UI. */

/** One workspace the user can pick a memory scope from. */
export interface AgentMemoryWorkspaceRow {
  /** Stable workspace registry id. */
  id: string
  /** Display title. */
  title: string
}

/** One durable memory entry as shown in Settings. */
export interface AgentMemoryEntryRow {
  /** Opaque entry id (from `@eddym06/traceagent-agent-memory`). */
  id: string
  /** Entry text. */
  text: string
  /** ISO-8601 creation instant. */
  createdAt: string
  /** ISO-8601 instant of the last update. */
  updatedAt: string
}

/** Input of `agentMemoryManager/listEntries`, `rememberEntry`, and `forgetEntry`. */
export interface AgentMemoryWorkspaceInput {
  /** Workspace registry id (from `listWorkspaces`) whose memory to act on. */
  workspaceId: string
}

/** Input of `agentMemoryManager/rememberEntry`. */
export interface AgentMemoryRememberInput extends AgentMemoryWorkspaceInput {
  /** Entry text to store. */
  text: string
  /** An existing entry id to overwrite instead of creating a new one. */
  id?: string
}

/** Input of `agentMemoryManager/forgetEntry`. */
export interface AgentMemoryForgetInput extends AgentMemoryWorkspaceInput {
  /** Entry id to remove. */
  id: string
}

/** Outcome of `rememberEntry`: a failure is data, so the UI shows the reason inline. */
export type AgentMemoryRememberResult =
  | { ok: true; entry: AgentMemoryEntryRow }
  | { ok: false; error: string }

/** Outcome of `forgetEntry`. */
export interface AgentMemoryForgetResult {
  /** Whether an entry was actually deleted. */
  deleted: boolean
}

/** One recorded dimension of the user profile. */
export interface UserProfileTraitRow {
  /** Which part of the profile. */
  dimension: string
  /** What is recorded for it. */
  value: string
  /** ISO-8601 instant of the last update. */
  updatedAt: string
}

/** The user profile as Settings shows it. */
export interface UserProfileView {
  /** Whether the profile is sent to the model and kept up to date. */
  enabled: boolean
  /** Recorded dimensions, in display order. */
  traits: UserProfileTraitRow[]
  /** Every dimension that can be recorded. */
  dimensions: string[]
}

/** Input of `agentMemoryManager/setProfileTrait`. */
export interface UserProfileTraitInput {
  /** One of {@link UserProfileView.dimensions}. */
  dimension: string
  /** New text; empty removes the dimension. */
  value: string
}

/** Input of `agentMemoryManager/setProfileEnabled`. */
export interface UserProfileEnabledInput {
  /** The new state. */
  enabled: boolean
}
