/** Wire types of the `externalAgents` Remote: the coding agents this installation can delegate to. */

/** Identity of one supported agent. */
export type ExternalAgentId = 'claude-code' | 'codex' | 'opencode' | 'cursor' | 'goose' | 'antigravity'

/** What this computer knows about one agent. Credential contents are never read. */
export interface ExternalAgentStatus {
  id: ExternalAgentId
  /** Product name. */
  label: string
  /** Whether the program the agent runs through was found. */
  installed: boolean
  /** Path of that program; empty for an agent TraceAgent ships, or when not found. */
  path: string
  /** `yes` when a saved sign-in was found; `unknown` when it cannot be told without running the agent. */
  signedIn: 'yes' | 'unknown'
  /** PowerShell command that installs it; empty when TraceAgent ships it. */
  installCommand: string
  /** Command that signs in. */
  loginCommand: string
  /** Whether a model can be chosen for it. */
  supportsModel: boolean
  /** The tool the model calls to delegate to it. */
  toolName: string
  /** Whether that tool is registered now. */
  active: boolean
  /** Why enabling it failed; empty otherwise. */
  error: string
}

/** Point-in-time list of the supported agents. */
export interface ExternalAgentList {
  agents: ExternalAgentStatus[]
}
