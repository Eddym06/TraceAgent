/**
 * The globally named `agent_access` tool: changes what one direct continuable
 * child may do to files and commands, and tells the child in the same call. It
 * stays separately loadable from the root plugin because only a deployment whose
 * delegation tool offers `access` needs it.
 * @module @eddym06/traceagent-tool-subagent-control/access
 */

import type { Context } from '@eddym06/cordis'
import { brandString } from '@eddym06/traceagent-brand'
import type { SessionId } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-subagent'
import { defineTool } from '@eddym06/traceagent-tools'

export const name = 'tool-subagent-access'
export const inject = ['tools', 'subagents']

/**
 * Register the `agent_access` tool.
 * @param ctx - context carrying the tool registry and subagent service.
 */
export function apply(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'agent_access',
    description: 'Change what a direct subagent may do to files and commands, then send it a message. Use it when a subagent '
      + 'reports that its access is too narrow for the task and you agree, or to take access away. A finished subagent '
      + 'starts working again with the new access. It cannot have more access than you.',
    parameters: {
      agent_id: { type: 'string', required: true, description: 'The agent id of your direct subagent.' },
      access: { type: 'string', enum: ['read-only', 'workspace-write', 'danger-full-access'], required: true, description: 'The new access.' },
      message: { type: 'string', required: true, description: 'What the subagent should do now, for example which step to retry.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { messageId: { type: 'string', required: true } },
      },
      render: args => [{ type: 'text', text: `agent ${args.agent_id} now has ${args.access} access and received your message` }],
    },
    async execute(args, exec) {
      const lead = exec.agent
      if (lead === undefined) throw new Error('agent_access requires a calling agent (exec.agent was undefined)')
      const messageId = await ctx.subagents.sendMessage(
        lead,
        brandString<SessionId>(args.agent_id),
        [{ type: 'text', text: args.message }],
        { signal: exec.signal, access: args.access },
      )
      return { messageId }
    },
  }))
}
