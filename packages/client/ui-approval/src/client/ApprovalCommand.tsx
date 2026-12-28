/** Approval-owned detail resolving a correlated Tool call's command or message. */
import type { PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { ChatNode } from '@eddym06/traceagent-client-ui-chat/client'
import type {} from './contract/slots.ts'

interface ApprovalToolCall {
  readonly callId: string
  readonly name?: string
  readonly argsRaw: string
}

/**
 * Extract what a correlated Tool call runs or sends: a shell command, or the message for another session.
 * @param call - Tool call arguments, when a correlated call exists.
 * @returns that text, or undefined for absent, malformed, or unrelated arguments.
 */
export function commandOf(call: ApprovalToolCall | undefined): string | undefined {
  if (call === undefined) return undefined
  try {
    const args = JSON.parse(call.argsRaw) as Record<string, unknown>
    const text = call.name === 'message_session' ? args.message : args.command
    return typeof text === 'string' ? text : undefined
  } catch {
    return undefined
  }
}

/**
 * Render the command or message of the Chat Tool node correlated with an approval.
 * @param props - Approval identity and Session-standard Chat selector hook.
 * @returns its text when the correlated call carries one.
 */
export function ApprovalCommand({ callId, useChat }: PropsRuntime<'conversation.approval.detail'>) {
  const command = useChat((snapshot) => {
    for (const node of snapshot.nodes.values()) {
      const root = node.kind === 'tool-call' ? (node as ChatNode<'tool-call'>).data.root : undefined
      if (root !== undefined && root.callId === callId && !('kind' in root)) return commandOf(root)
    }
    return undefined
  })
  return command ?? null
}
