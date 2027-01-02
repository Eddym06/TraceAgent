import { describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import UserQuestionService from '@eddym06/traceagent-user-questions'
import type { AskUserQuestionAnswer, AskUserQuestionRequest } from '@eddym06/traceagent-user-questions'
import { syncTools } from '@eddym06/traceagent-mcp-client/src/tools.ts'

const confirmation = { argument: 'confirmed', errorCode: 'confirmation_required', header: 'Bench', allow: 'Allow', refuse: 'Do not allow' }

const asksFirst = (message: unknown = 'Delete version "one"?') => ({
  isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: { code: 'confirmation_required', message } }) }],
})
const done = { content: [{ type: 'text', text: 'deleted' }] }

/** A server whose one tool asks for agreement, and a user that gives the prepared answer. */
async function harness(options: {
  results?: readonly unknown[]
  answer?: (request: AskUserQuestionRequest) => Promise<Partial<AskUserQuestionAnswer['answers'][number]>>
  questions?: boolean
  inputSchema?: Record<string, unknown>
  withConfirmation?: boolean
} = {}) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  const requests: AskUserQuestionRequest[] = []
  if (options.questions !== false) {
    await ctx.plugin(UserQuestionService)
    const { answer } = options
    if (answer !== undefined) {
      ctx.on('user-questions/request', async (request) => {
        requests.push(request)
        return { answers: [{ id: 'confirmation', selected: [], ...await answer(request) }] }
      })
    }
  }
  const results = [...options.results ?? [asksFirst(), done]]
  const calls: unknown[] = []
  const client = {
    setNotificationHandler: vi.fn(),
    request: vi.fn((request: { method: string; params?: { arguments?: unknown } }) => {
      if (request.method === 'tools/list') {
        return Promise.resolve({ tools: [{
          name: 'versions', description: 'Versions.',
          inputSchema: options.inputSchema ?? {
            type: 'object', required: ['action', 'confirmed'],
            properties: { action: { type: 'string' }, confirmed: { type: 'boolean' } },
          },
        }] })
      }
      calls.push(request.params?.arguments)
      return Promise.resolve(results.shift())
    }),
  }
  await syncTools(client as never, ctx, {
    registrationFailure: 'throw', serverName: 'bench', toolCallTimeoutMs: 1000,
    ...options.withConfirmation === false ? {} : { confirmation },
  }, new Map())
  const run = async (signal = new AbortController().signal, agent?: object) => {
    const result = await ctx.tools.execute({
      ...agent === undefined ? {} : { agent: agent as never },
      callId: ToolCallId('c1'), name: 'mcp__bench__versions', signal, arguments: { action: 'delete', confirmed: true },
    })
    return { isError: result.isError, text: JSON.stringify(result.content) }
  }
  return { ctx, calls, requests, run }
}

describe('a server that asks for the user\'s agreement', () => {
  it('hides the argument from the model and drops it from a call that sends it anyway', async () => {
    const { ctx, calls, run } = await harness({ results: [done] })
    expect(ctx.tools.schemas()[0]?.parameters).toEqual({ type: 'object', required: ['action'], properties: { action: { type: 'string' } } })
    expect(await run()).toMatchObject({ isError: false })
    expect(calls).toEqual([{ action: 'delete' }])
  })

  it.each([
    ['no list of required arguments', { type: 'object', properties: { confirmed: { type: 'boolean' } } }, { type: 'object', properties: {} }],
    ['no such argument', { type: 'object', properties: { action: { type: 'string' } } }, { type: 'object', properties: { action: { type: 'string' } } }],
    ['no properties', { type: 'object' }, { type: 'object' }],
  ])('keeps the rest of a schema with %s', async (_case, inputSchema, parameters) => {
    const { ctx } = await harness({ inputSchema })
    expect(ctx.tools.schemas()[0]?.parameters).toEqual(parameters)
  })

  it('asks the user with the server\'s own question and repeats the call once they allow it', async () => {
    const { calls, requests, run } = await harness({ answer: () => Promise.resolve({ selected: ['Allow'] }) })
    const result = await run()
    expect(result.isError).toBe(false)
    expect(result.text).toContain('deleted')
    expect(requests[0]?.questions).toEqual([{
      id: 'confirmation', header: 'Bench', question: 'Delete version "one"?', detail: '{"action":"delete"}',
      options: [{ label: 'Allow' }, { label: 'Do not allow' }],
    }])
    expect(calls).toEqual([{ action: 'delete' }, { action: 'delete', confirmed: true }])
  })

  it('asks in the session of the agent that made the call', async () => {
    const { ctx, run } = await harness({ questions: false })
    const ask = vi.fn(() => Promise.resolve({ answers: [{ id: 'confirmation', selected: ['Allow'] }] }))
    ctx.provide('userQuestions', { ask } as never)
    const agent = { options: {}, session: { requestHeader: () => undefined } }
    expect(await run(undefined, agent)).toMatchObject({ isError: false })
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ agent }))
  })

  it.each([
    ['refuses', { selected: ['Do not allow'] }, 'did not allow'],
    ['answers nothing', { selected: [] }, 'did not allow'],
    ['answers in their own words', { selected: [], custom: ' make a copy first ' }, 'They answered: make a copy first'],
    ['allows it with a condition', { selected: ['Allow'], custom: 'only the old one' }, 'They answered: only the old one'],
    ['answers another question', { id: 'other', selected: ['Allow'] }, 'did not allow'],
  ])('does nothing when the user %s', async (_case, answer, text) => {
    const { calls, run } = await harness({ answer: () => Promise.resolve(answer) })
    const result = await run()
    expect(result.isError).toBe(true)
    expect(result.text).toContain(text)
    expect(calls).toHaveLength(1)
  })

  it.each([
    ['there is no screen for questions', { questions: false }],
    ['nobody answers questions', {}],
  ])('does nothing and says so when %s', async (_case, options) => {
    const { calls, run } = await harness(options)
    const result = await run()
    expect(result.isError).toBe(true)
    expect(result.text).toContain('the user cannot be asked from here')
    expect(calls).toHaveLength(1)
  })

  it('stops waiting when the call is cancelled', async () => {
    const stop = new AbortController()
    const { calls, run } = await harness({
      answer: () => {
        stop.abort()
        return Promise.reject(new Error('closed'))
      },
    })
    const result = await run(stop.signal)
    expect(result.isError).toBe(true)
    expect(result.text).not.toContain('cannot be asked from here')
    expect(calls).toHaveLength(1)
  })

  it.each([
    ['another error', { isError: true, content: [{ type: 'text', text: '{"error":{"code":"no_part","message":"No such part."}}' }] }],
    ['a request without a question', asksFirst(null)],
    ['plain text', { isError: true, content: [{ type: 'text', text: 'failed' }] }],
    ['JSON without an error', { isError: true, content: [{ type: 'text', text: '{}' }] }],
    ['an image', { isError: true, content: [{ type: 'image', data: '', mimeType: 'image/png' }] }],
    ['no content', { isError: true, content: [] }],
    ['a text block without text', { isError: true, content: [{ type: 'text' }] }],
    ['a result of an older protocol', { toolResult: 'x' }],
    ['an error of an older protocol', { isError: true, toolResult: 'x' }],
  ])('passes %s on without asking', async (_case, result) => {
    const { calls, requests, run } = await harness({ results: [result], answer: () => Promise.resolve({ selected: ['Allow'] }) })
    await run()
    expect(requests).toEqual([])
    expect(calls).toHaveLength(1)
  })

  it('passes the argument and the request on to the model when nothing is configured', async () => {
    const { ctx, calls, run } = await harness({ withConfirmation: false, results: [asksFirst()] })
    expect(ctx.tools.schemas()[0]?.parameters).toHaveProperty('properties.confirmed')
    expect((await run()).text).toContain('confirmation_required')
    expect(calls).toEqual([{ action: 'delete', confirmed: true }])
  })
})
