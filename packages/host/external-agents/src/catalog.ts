/**
 * The supported external agents: how each is found, installed, signed in to, and driven.
 * Commands and flags are those each product documents.
 * @module @eddym06/traceagent-host-external-agents/catalog
 */

import type { ExternalAgentId } from './types.ts'

/** How a run reaches the agent: a provider package for its SDK or app server, the Agent Client Protocol, or a one-shot print command. */
export type ExternalAgentKind = 'claude-code' | 'codex' | 'acp' | 'print'

/** One catalog entry. */
export interface ExternalAgentEntry {
  readonly id: ExternalAgentId
  readonly label: string
  readonly kind: ExternalAgentKind
  /** Program names to look for, in order. */
  readonly executables: readonly string[]
  /** Windows file extensions accepted, in order; omitted accepts `.exe`, `.cmd` and `.bat`. */
  readonly extensions?: readonly string[]
  /** Directories under `%LOCALAPPDATA%` searched after `PATH`. */
  readonly localAppData: readonly string[]
  /** Text the found path must contain, for a program name too generic to trust on its own. */
  readonly pathMustContain?: string
  /** Arguments that start the agent's protocol server. */
  readonly args: readonly string[]
  readonly installCommand: string
  readonly loginCommand: string
  /** Files under the home directory whose presence shows a saved sign-in. */
  readonly signInFiles: readonly string[]
  readonly supportsModel: boolean
}

/** Every supported agent, in the order the settings card lists them. */
export const EXTERNAL_AGENTS: readonly ExternalAgentEntry[] = [
  {
    id: 'claude-code', label: 'Claude Code', kind: 'claude-code', executables: ['claude'], localAppData: [], args: [],
    // The SDK starts the program itself and passes it text arguments, which a script shim would hand to the command interpreter.
    extensions: ['.exe'],
    installCommand: 'irm https://claude.ai/install.ps1 | iex', loginCommand: 'claude',
    signInFiles: ['.claude/.credentials.json'], supportsModel: true,
  },
  {
    id: 'codex', label: 'Codex', kind: 'codex', executables: ['codex'], localAppData: [], args: [],
    installCommand: 'npm install -g @openai/codex', loginCommand: 'codex login',
    signInFiles: ['.codex/auth.json'], supportsModel: true,
  },
  {
    id: 'opencode', label: 'OpenCode', kind: 'acp', executables: ['opencode'], localAppData: [], args: ['acp'],
    installCommand: 'npm install -g @opencode/cli', loginCommand: 'opencode auth login',
    signInFiles: [], supportsModel: false,
  },
  {
    id: 'cursor', label: 'Cursor', kind: 'acp', executables: ['cursor-agent', 'agent'], localAppData: ['cursor-agent'],
    pathMustContain: 'cursor', args: ['acp'],
    installCommand: "irm 'https://cursor.com/install?win32=true' | iex", loginCommand: 'agent login',
    signInFiles: [], supportsModel: false,
  },
  {
    id: 'goose', label: 'Goose', kind: 'acp', executables: ['goose'], localAppData: [],
    args: ['acp', '--with-builtin', 'developer'],
    installCommand: 'irm https://github.com/aaif-goose/goose/releases/download/stable/download_cli.ps1 | iex',
    loginCommand: 'goose configure', signInFiles: [], supportsModel: false,
  },
  {
    id: 'antigravity', label: 'Antigravity', kind: 'print', executables: ['agy'], localAppData: ['agy/bin'], args: [],
    installCommand: '', loginCommand: 'agy', signInFiles: [], supportsModel: true,
  },
]

/**
 * The model-facing tool name of one agent.
 * @param id - agent identity.
 * @returns `subagent_` followed by the identity with underscores.
 */
export function externalToolName(id: ExternalAgentId): string {
  return `subagent_${id.replaceAll('-', '_')}`
}
