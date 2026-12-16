/** One-shot, read-only model proposal for a reviewed workspace merge conflict. */
import type { Context } from '@eddym06/cordis'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { ConflictProposalRequest } from '@eddym06/traceagent-workspace-merge'

const MAX_PROPOSAL_CHARS = 1_000_000

/**
 * Ask the session's default model to propose merged text for one conflicting file.
 * @param ctx - plugin context the call runs in.
 * @param request - conflict to propose merged text for.
 * @returns resolves with the proposed file text.
 */
export async function proposeWorkspaceMergeText(ctx: Context, request: ConflictProposalRequest): Promise<string> {
  const selection = ctx.agentDefaultModel.currentSelection()
  const messages = [createUserMessage({
    content: [{ type: 'text', text: JSON.stringify(request) }], source: { kind: 'user' },
  })]
  let text = ''
  let completed = false
  for await (const chunk of ctx.llm.stream({
    provider: selection.provider, model: selection.model,
    ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
    system: 'Propose a merged UTF-8 file from the JSON conflict record. Output only the complete file contents. Preserve user intent from all three versions where possible. Do not execute tools or modify files.',
    messages, maxTokens: 8192,
  })) {
    if (chunk.type === 'text-delta') {
      text += chunk.text
      if (text.length > MAX_PROPOSAL_CHARS) throw new Error('workspace merge proposal exceeded its size limit')
    }
    if (chunk.type === 'finish') {
      if (chunk.reason.kind !== 'stop') throw new Error(`workspace merge proposal did not complete: ${chunk.reason.kind}`)
      completed = true
    }
  }
  if (!completed) throw new Error('workspace merge proposal ended without a finish frame')
  return text
}
