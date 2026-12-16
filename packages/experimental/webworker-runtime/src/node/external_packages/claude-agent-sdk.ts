/**
 * `@anthropic-ai/claude-agent-sdk` stub. The Claude Code subagent drives the
 * SDK, which launches the Claude Code program as a child process; nothing in a
 * browser can run that program, and the SDK's entry file is a launcher script
 * the image leaves out. Importing the plugin still works, so a composition that
 * lists it boots, and the loud failure comes when a run starts.
 */

/**
 * Start a Claude Code run. In the worker there is no program to launch.
 * @returns never; it always throws.
 */
export function query(): never {
  throw new Error('@anthropic-ai/claude-agent-sdk: the Claude Code subagent cannot run in the browser worker, because it launches the Claude Code program as a child process')
}

/** CommonJS interop marker: the worker loader hands `default` to default imports (see ../builtins.ts). */
export const __esModule = true

/** CommonJS default export: the members `require()` hands a caller of this module. */
export default { query }
