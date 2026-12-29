/**
 * How each registered tool relates to the change journal. A turn is only fully
 * undoable when every tool it ran either writes through the filesystem seam or
 * writes nothing, so a tool that may write outside the seam marks the turn
 * partially tracked before it even runs.
 * @module @eddym06/traceagent-session-checkpoint-policy/untracked-tools
 */

/** A tool that may change files without passing through `ctx.fs`. */
export const SHELL_NOT_TRACKED = 'shell-not-tracked'

/** A tool that executes user code or drives a browser or plugin outside `ctx.fs`. */
export const CODE_EXEC_NOT_TRACKED = 'code-exec-not-tracked'

/** An external MCP server's tool. */
export const MCP_NOT_TRACKED = 'mcp-not-tracked'

/** A tool that hands work to another agent, which writes through its own runtime. */
export const SUBAGENT_NOT_TRACKED = 'subagent-not-tracked'

/** A tool this deployment does not classify; treated as an untracked writer. */
export const TOOL_NOT_TRACKED = 'tool-not-tracked'

/** Coverage classification of one tool. */
export type ToolTracking =
  | 'fs-tracked'
  | 'read-only'
  | typeof SHELL_NOT_TRACKED
  | typeof CODE_EXEC_NOT_TRACKED
  | typeof MCP_NOT_TRACKED
  | typeof SUBAGENT_NOT_TRACKED
  | typeof TOOL_NOT_TRACKED

/** Model-facing name prefix `mcp-client` gives every MCP server's tools. */
const MCP_TOOL_PREFIX = 'mcp__'

/** Every classification a deployment may name in `changeJournal.untracked`. */
const TRACKING_VALUES = new Set<string>([
  'fs-tracked',
  'read-only',
  SHELL_NOT_TRACKED,
  CODE_EXEC_NOT_TRACKED,
  MCP_NOT_TRACKED,
  SUBAGENT_NOT_TRACKED,
  TOOL_NOT_TRACKED,
])

/** Names one turn may record before later ones are dropped. */
export const UNTRACKED_TOOL_LIMIT = 20

/**
 * Default classification of every tool this repository ships, keyed by the
 * model-facing name. `shell-not-tracked` covers a command interpreter, and the
 * remaining reasons name the executor behind the tool.
 */
export const DEFAULT_TOOL_TRACKING: Readonly<Record<string, ToolTracking>> = Object.freeze({
  // Filesystem tools: mutations go through the seam the journal listens on.
  write: 'fs-tracked',
  edit: 'fs-tracked',
  replace_lines: 'fs-tracked',
  delete: 'fs-tracked',
  str_replace_editor: 'fs-tracked',
  multi_file_edit: 'fs-tracked',
  patch: 'fs-tracked',
  // lsp_code_action writes every edited file through the filesystem seam.
  lsp_code_action: 'fs-tracked',
  // lsp_rename writes every renamed file through the filesystem seam.
  lsp_rename: 'fs-tracked',
  ast_replace: 'fs-tracked',
  // Path tools move content with readBytes, writeBytes, and remove, so a move is one removal plus one creation.
  move_file: 'fs-tracked',
  copy_file: 'fs-tracked',
  make_dir: 'fs-tracked',
  file_info: 'read-only',
  read: 'read-only',
  read_image: 'read-only',
  glob: 'read-only',
  grep: 'read-only',
  ast_search: 'read-only',
  read_document: 'read-only',
  present: 'read-only',
  scout: 'read-only',
  api_lookup: 'read-only',
  trace_resolve: 'read-only',
  data_peek: 'read-only',
  audio_inspect: 'read-only',
  audio_events: 'read-only',
  audio_transcribe: 'read-only',
  // Writes nothing in the workspace; a saved clip goes to its own temporary folder.
  audio_browser_listen: 'read-only',
  ci_doctor: 'read-only',
  probe: CODE_EXEC_NOT_TRACKED,
  perf_profile: SHELL_NOT_TRACKED,
  codemod: 'fs-tracked',
  migrate_check: 'read-only',
  test_impact: SHELL_NOT_TRACKED,
  snapshot_review: 'read-only',
  env_doctor: SHELL_NOT_TRACKED,
  envylock_run: SHELL_NOT_TRACKED,
  // Starts the app in copies of the project, with a command that could still name a path outside them.
  preview_change: SHELL_NOT_TRACKED,
  // The vault is the user's, not part of the workspace; a web request changes nothing here.
  envylock_request: 'read-only',
  envylock_list: 'read-only',
  envylock_forget: 'read-only',
  envylock_http: 'read-only',
  envylock_env_check: 'read-only',
  envylock_test: 'read-only',
  // Command interpreters and terminals run in their own process tree.
  bash: SHELL_NOT_TRACKED,
  pwsh: SHELL_NOT_TRACKED,
  // Each step of a chain is its own nested bash or pwsh call.
  run_chain: SHELL_NOT_TRACKED,
  bisect: SHELL_NOT_TRACKED,
  run_code: CODE_EXEC_NOT_TRACKED,
  // The test suite is project code that may write anywhere.
  run_tests: CODE_EXEC_NOT_TRACKED,
  terminal_open: SHELL_NOT_TRACKED,
  terminal_send: SHELL_NOT_TRACKED,
  terminal_signal: SHELL_NOT_TRACKED,
  terminal_close: SHELL_NOT_TRACKED,
  terminal_read: 'read-only',
  terminal_list: 'read-only',
  job_kill: SHELL_NOT_TRACKED,
  job_list: 'read-only',
  job_output: 'read-only',
  // Plugin and browser execution happens outside the journaled seam.
  cordis_define: CODE_EXEC_NOT_TRACKED,
  cordis_undefine: CODE_EXEC_NOT_TRACKED,
  cordis_run: CODE_EXEC_NOT_TRACKED,
  cordis_stop: CODE_EXEC_NOT_TRACKED,
  cordis_inspect_list: 'read-only',
  cordis_inspect_query: 'read-only',
  cordis_inspect_self: 'read-only',
  browser_click: CODE_EXEC_NOT_TRACKED,
  browser_cdp: 'read-only',
  browser_close: CODE_EXEC_NOT_TRACKED,
  browser_console: 'read-only',
  browser_dialog: CODE_EXEC_NOT_TRACKED,
  browser_drag: CODE_EXEC_NOT_TRACKED,
  browser_eval: CODE_EXEC_NOT_TRACKED,
  browser_extract: CODE_EXEC_NOT_TRACKED,
  browser_fill_form: CODE_EXEC_NOT_TRACKED,
  browser_navigate: CODE_EXEC_NOT_TRACKED,
  browser_network: 'read-only',
  browser_observe: CODE_EXEC_NOT_TRACKED,
  browser_perf: 'read-only',
  browser_press: CODE_EXEC_NOT_TRACKED,
  browser_screenshot: CODE_EXEC_NOT_TRACKED,
  browser_scroll: CODE_EXEC_NOT_TRACKED,
  browser_select: CODE_EXEC_NOT_TRACKED,
  browser_tabs: CODE_EXEC_NOT_TRACKED,
  browser_type: CODE_EXEC_NOT_TRACKED,
  browser_upload: CODE_EXEC_NOT_TRACKED,
  browser_wait: CODE_EXEC_NOT_TRACKED,
  // A tracer writes its runner with `node:fs`, not through the seam.
  trace_prepare: TOOL_NOT_TRACKED,
  trace_report: 'read-only',
  checkpoint_restore: TOOL_NOT_TRACKED,
  checkpoint_diff: 'read-only',
  checkpoint_list: 'read-only',
  // Another agent works through its own runtime and tool set.
  subagent: SUBAGENT_NOT_TRACKED,
  spawn_teammate: SUBAGENT_NOT_TRACKED,
  wait_agent: SUBAGENT_NOT_TRACKED,
  send_message: SUBAGENT_NOT_TRACKED,
  message_session: SUBAGENT_NOT_TRACKED,
  // The host moves the files after the turn, into a folder of another session.
  turn_into_project: TOOL_NOT_TRACKED,
  workflow: SUBAGENT_NOT_TRACKED,
  ralph: SUBAGENT_NOT_TRACKED,
  agent_access: 'read-only',
  agent_delete: 'read-only',
  agent_restrict: 'read-only',
  agent_status: 'read-only',
  interrupt_agent: 'read-only',
  list_agents: 'read-only',
  list_subagent_models: 'read-only',
  team_task_create: 'read-only',
  team_task_get: 'read-only',
  team_task_list: 'read-only',
  team_task_update: 'read-only',
  // Tools that only read or record session-side state.
  ask_user_question: 'read-only',
  propose_next_actions: 'read-only',
  show_widget: 'read-only',
  todo_write: 'read-only',
  create_goal: 'read-only',
  get_goal: 'read-only',
  update_goal: 'read-only',
  schedule_create: 'read-only',
  schedule_delete: 'read-only',
  schedule_list: 'read-only',
  memory_forget: 'read-only',
  memory_list: 'read-only',
  memory_remember: 'read-only',
  profile_update: 'read-only',
  skill: 'read-only',
  impact: 'read-only',
  lsp: 'read-only',
  web_fetch: 'read-only',
  web_search: 'read-only',
  ports: 'read-only',
  session_event_read: 'read-only',
  session_event_search: 'read-only',
  session_event_trace: 'read-only',
  session_search: 'read-only',
  find_sessions: 'read-only',
  read_session: 'read-only',
  session_trace: 'read-only',
})

/**
 * Judge a deployment's tool-tracking overrides once, at load.
 * @param config - overrides keyed by tool name.
 * @param path - prefix naming the configuration location in thrown messages.
 * @returns the frozen overrides, or `undefined` when the deployment supplies none.
 * @throws when a value is not one of the documented classifications.
 */
export function resolveToolTracking(
  config: Readonly<Record<string, string>> | undefined,
  path: string,
): Readonly<Record<string, ToolTracking>> | undefined {
  if (config === undefined) return undefined
  for (const [name, tracking] of Object.entries(config)) {
    if (!TRACKING_VALUES.has(tracking)) {
      throw new Error(`${path}.${name} must be one of ${[...TRACKING_VALUES].join(', ')}, got ${JSON.stringify(tracking)}`)
    }
  }
  return Object.freeze({ ...config as Record<string, ToolTracking> })
}

/**
 * Classify one model-facing tool name.
 * @param name - tool name the runtime dispatches.
 * @param overrides - deployment classification keyed by tool name.
 * @returns the classification; an unlisted name is `tool-not-tracked`.
 */
export function toolTracking(name: string, overrides?: Readonly<Record<string, ToolTracking>>): ToolTracking {
  const override = overrides?.[name]
  if (override !== undefined) return override
  if (name.startsWith(MCP_TOOL_PREFIX)) return MCP_NOT_TRACKED
  return DEFAULT_TOOL_TRACKING[name] ?? TOOL_NOT_TRACKED
}

/**
 * The reason a turn records for one tool.
 * @param name - tool name the runtime dispatches.
 * @param overrides - deployment classification keyed by tool name.
 * @returns the coverage reason, or `undefined` when the tool cannot change files
 *   outside the journal.
 */
export function untrackedToolReason(
  name: string,
  overrides?: Readonly<Record<string, ToolTracking>>,
): string | undefined {
  const tracking = toolTracking(name, overrides)
  return tracking === 'fs-tracked' || tracking === 'read-only' ? undefined : tracking
}
