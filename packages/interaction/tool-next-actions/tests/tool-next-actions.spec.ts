import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import * as toolNextActions from '@eddym06/traceagent-tool-next-actions'
import { readNextActions } from '../src/index.ts'

const testToolSignal = new AbortController().signal

async function setup() {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(toolNextActions)
  return ctx
}

const OFFER = {
  question: 'Should I create a DAC tone-test sketch as a separate environment?',
  detail: 'It lives in firmware/experiments/dac_tone and sweeps 0–5 V; firmware/src stays untouched.',
  actions: [
    { label: 'Yes, create it', prompt: 'Create the DAC tone-test sketch in firmware/experiments/dac_tone.' },
    { label: 'Not now', decline: true },
  ],
}

describe('propose_next_actions tool', () => {
  it('registers a model-facing tool schema', async () => {
    const ctx = await setup()
    const schema = ctx.tools.schemas().find(tool => tool.name === 'propose_next_actions')
    expect(schema).toMatchObject({
      name: 'propose_next_actions',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          detail: { type: 'string' },
          actions: { type: 'array' },
        },
        required: ['question', 'actions'],
      },
    })
    expect(schema?.description).toContain('Offer the user an optional end-of-turn follow-up card')
    expect(schema?.description).toContain('Offer it by default when the turn created, built, or changed something')
    expect(schema?.description).toContain('use ask_user_question for all questions and user decisions')
  })

  it('records the offer and returns at once instead of waiting for an answer', async () => {
    const ctx = await setup()
    const result = await ctx.tools.execute({
      signal: testToolSignal,
      callId: ToolCallId('next-1'),
      name: 'propose_next_actions',
      arguments: OFFER,
    })
    expect(result).toMatchObject({ isError: false, content: [{ type: 'text', text: '{"shown":true}' }] })
  })

  it('accepts an offer without detail and a single choice', async () => {
    const ctx = await setup()
    const result = await ctx.tools.execute({
      signal: testToolSignal,
      callId: ToolCallId('next-2'),
      name: 'propose_next_actions',
      arguments: { question: 'Clean up the stale build output?', actions: [{ label: 'Clean', prompt: 'Clean the build output.' }] },
    })
    expect(result.isError).toBe(false)
  })

  it('rejects a fourth choice rather than truncating the offer', async () => {
    const ctx = await setup()
    const result = await ctx.tools.execute({
      signal: testToolSignal,
      callId: ToolCallId('next-3'),
      name: 'propose_next_actions',
      arguments: {
        question: 'Pick one',
        actions: [
          { label: 'A', prompt: 'Do A' },
          { label: 'B', prompt: 'Do B' },
          { label: 'C', prompt: 'Do C' },
          { label: 'D', prompt: 'Do D' },
        ],
      },
    })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('at most 3 actions')
  })

  it('rejects an empty question and an oversized prompt', async () => {
    const ctx = await setup()
    const empty = await ctx.tools.execute({
      signal: testToolSignal,
      callId: ToolCallId('next-4'),
      name: 'propose_next_actions',
      arguments: { question: '   ', actions: [{ label: 'Go', prompt: 'Go' }] },
    })
    expect(empty.isError).toBe(true)

    const oversized = await ctx.tools.execute({
      signal: testToolSignal,
      callId: ToolCallId('next-5'),
      name: 'propose_next_actions',
      arguments: { question: 'Proceed?', actions: [{ label: 'Go', prompt: 'x'.repeat(1001) }] },
    })
    expect(oversized.isError).toBe(true)
    expect(JSON.stringify(oversized.content)).toContain('the limit is 1000')
  })

  it('accepts an offer whose choices carry fields it does not use', async () => {
    const ctx = await setup()
    const result = await ctx.tools.execute({
      signal: testToolSignal,
      callId: ToolCallId('next-6'),
      name: 'propose_next_actions',
      arguments: { question: 'Proceed?', actions: [{ label: 'Go', prompt: 'Go', description: 'extra' }] },
    })
    expect(result.isError).toBe(false)
  })

  it('removes the tool when its plugin is disposed', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    const fiber = await ctx.plugin(toolNextActions)
    expect(ctx.tools.get('propose_next_actions')).toBeDefined()
    await fiber.dispose()
    expect(ctx.tools.get('propose_next_actions')).toBeUndefined()
    await ctx.fiber.dispose()
  })
})

describe('readNextActions', () => {
  it('trims the copy and keeps the recorded order', () => {
    expect(readNextActions({ ...OFFER, question: ` ${OFFER.question} ` })).toEqual({
      question: OFFER.question,
      detail: OFFER.detail,
      actions: [
        { label: 'Yes, create it', prompt: 'Create the DAC tone-test sketch in firmware/experiments/dac_tone.' },
        { label: 'Not now', decline: true },
      ],
    })
  })

  it('drops the prompt and unused fields of a decline choice', () => {
    expect(readNextActions({ question: 'Proceed?', actions: [{ label: 'No', decline: true, prompt: 'Stop', id: 1 }] }).actions)
      .toEqual([{ label: 'No', decline: true }])
  })

  it('cuts a long label to 48 characters without splitting a surrogate pair', () => {
    const labelOf = (label: string) => readNextActions({ question: 'Proceed?', actions: [{ label, prompt: 'Go' }] }).actions[0]?.label
    expect(labelOf('a'.repeat(48))).toBe('a'.repeat(48))
    expect(labelOf('a'.repeat(60))).toBe(`${'a'.repeat(47)}…`)
    expect(labelOf(`${'a'.repeat(46)}😀bb`)).toBe(`${'a'.repeat(46)}…`)
  })

  it('rejects a non-object payload and a missing choice list', () => {
    expect(() => readNextActions('offer')).toThrow('arguments must be an object')
    expect(() => readNextActions({ question: 'Proceed?' })).toThrow('actions must be a non-empty array')
  })
})
