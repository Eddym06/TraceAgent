import { Context } from '@eddym06/cordis'
import { expect, it, vi } from 'vitest'
// Real filesystem and process work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import type { StreamChunk } from '@eddym06/traceagent-llm'
import { proposeWorkspaceMergeText } from '../src/workspace-merge-proposer.ts'

const request = {
  path: 'file.txt', reason: 'text-overlap' as const,
  base: 'a', dest: 'b', incoming: 'c', context: 'intent',
}

function context(chunks: StreamChunk[], reasoningEffort?: string): Context {
  const ctx = new Context()
  ctx.provide('agentDefaultModel', {
    currentSelection: () => ({ provider: 'test', model: 'merge', reasoningEffort }),
  } as never)
  ctx.provide('llm', {
    stream: async function* () { yield* chunks },
  } as never)
  return ctx
}

it('returns a bounded model proposal without applying any changes', async () => {
  const ctx = context([
    { type: 'text-delta', index: 0, text: 'merged' },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  await expect(proposeWorkspaceMergeText(ctx, request)).resolves.toBe('merged')
  await expect(proposeWorkspaceMergeText(context([
    { type: 'finish', reason: { kind: 'stop' } },
  ], 'medium'), request)).resolves.toBe('')
})

it('rejects incomplete, failed, and oversized model output', async () => {
  await expect(proposeWorkspaceMergeText(context([]), request)).rejects.toThrow('without a finish')
  await expect(proposeWorkspaceMergeText(context([
    { type: 'finish', reason: { kind: 'max-tokens' } },
  ]), request)).rejects.toThrow('did not complete')
  await expect(proposeWorkspaceMergeText(context([
    { type: 'text-delta', index: 0, text: 'x'.repeat(1_000_001) },
  ]), request)).rejects.toThrow('size limit')
})
