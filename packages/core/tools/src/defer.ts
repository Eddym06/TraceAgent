/**
 * Deferred tool loading transport: when a deployment lists tool names under
 * `Config.defer`, those tools stay registered in {@link ToolRuntime} but are
 * omitted from initial model schemas and rejected until activated for that
 * agent scope through `enable_tools`.
 * @module @eddym06/traceagent-tools/src/defer
 */

import { defineTool } from './schema.ts'
import type { ToolDefinition, ToolRuntime } from './index.ts'
import type {} from './types.ts'

/** The model-facing name of the deferred-tool activation transport. */
export const ENABLE_TOOLS_NAME = 'enable_tools'

/**
 * Compact one-line summary of a deferred tool description for the
 * `enable_tools` index.
 * @param description - the tool's full model-facing description.
 * @param maxChars - maximum length of the returned summary.
 * @returns the trimmed first sentence, truncated with an ellipsis when needed.
 */
export function deferredSummary(description: string, maxChars = 120): string {
  const collapsed = description.replace(/\s+/g, ' ').trim()
  if (collapsed.length === 0) return '(no description)'
  const dot = collapsed.indexOf('. ')
  const sentence = dot !== -1 && dot < maxChars ? collapsed.slice(0, dot + 1) : collapsed
  if (sentence.length <= maxChars) return sentence
  return `${sentence.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`
}

/**
 * Render the `enable_tools` description with the unactivated deferred tools
 * available in one scope.
 * @param deferred - deferred tool definitions still hidden from the scope.
 * @returns the model-facing tool description.
 */
export function buildEnableToolsDescription(deferred: ReadonlyMap<string, ToolDefinition>): string {
  const lines = [...deferred.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, def]) => `- ${name}: ${deferredSummary(def.description)}`)
  return [
    'Enable one or more deferred tools for the rest of this session before calling them.',
    'Available deferred tools:',
    ...lines,
  ].join('\n')
}

/**
 * Build the stateless `enable_tools` transport bound to one {@link ToolRuntime}.
 * @param registry - the owning tool runtime.
 * @returns the tool definition inserted into scopes that still have deferred tools.
 */
export function createEnableToolsTool(registry: ToolRuntime): ToolDefinition {
  return defineTool({
    name: ENABLE_TOOLS_NAME,
    description: 'Enable one or more deferred tools for the rest of this session before calling them.',
    parameters: {
      names: {
        type: 'array',
        items: { type: 'string' },
        required: true,
        description: 'Deferred tool names to enable for this session.',
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          activated: { type: 'array', items: { type: 'string' }, required: true },
          alreadyActive: { type: 'array', items: { type: 'string' }, required: true },
        },
        additionalProperties: false,
      },
      render(_args, value) {
        const result = value as { activated: string[]; alreadyActive: string[] }
        const parts: string[] = []
        if (result.activated.length > 0) {
          parts.push(`Enabled for this session: ${result.activated.join(', ')}.`)
        }
        if (result.alreadyActive.length > 0) {
          parts.push(`Already enabled: ${result.alreadyActive.join(', ')}.`)
        }
        if (parts.length === 0) parts.push('No tools enabled.')
        return [{ type: 'text', text: parts.join(' ') }]
      },
    },
    async execute(args, exec) {
      if (exec.agent === undefined) {
        throw new Error(`${ENABLE_TOOLS_NAME} requires an agent scope`)
      }
      const names = args.names
      if (names.length === 0) {
        throw new Error(`${ENABLE_TOOLS_NAME}: pass at least one deferred tool name`)
      }
      const result = registry.activateFor(exec.agent, names)
      if (result.activated.length > 0) {
        exec.agent.session.append('tool/activated', { names: result.activated }, { ignorable: true })
      }
      return result
    },
  })
}
