import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import type { Agent } from '@eddym06/traceagent-agent'
import { brandString } from '@eddym06/traceagent-brand'
import { ProposalBuildError } from '@eddym06/traceagent-change-proposals'
import type { ProposalId, ProposalInfo, ProposalOutcome, ProposalPageReport, ProposalRequest } from '@eddym06/traceagent-change-proposals'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import * as ChangeProposalTool from '../src/index.ts'
import { describeOutcome } from '../src/index.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

const PROPOSAL: ProposalInfo = {
  id: brandString<ProposalId>('p1'), title: 'Green', summary: 'Turns green.', state: 'ready', page: '/pricing', realData: false,
  files: [{ path: 'a.css', kind: 'modified' }],
  views: [
    { name: 'desktop', width: 1280, heights: { before: 900, after: 900 }, changed: 0.1234, changedFrom: 40 },
    { name: 'mobile', width: 390, heights: { before: 900, after: 900 }, changed: 0.0001, changedFrom: 40 },
  ],
}
const REPORT: ProposalPageReport = { title: 'Prices', url: 'http://localhost:4000/pricing', text: 'Our prices', newErrors: [] }
const AGENT = { id: 'lead' } as unknown as Agent

async function mount(outcome: ProposalOutcome | Error = { proposal: PROPOSAL, page: REPORT }, approval?: string) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  const propose = vi.fn((_request: ProposalRequest) => outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome))
  ctx.provide('changeProposals', { propose } as never)
  const request = vi.fn(() => Promise.resolve(approval))
  if (approval !== undefined) ctx.provide('approval', { request } as never)
  await ctx.plugin(ChangeProposalTool)
  const call = (args: unknown): Promise<ToolExecutionResult> => ctx.tools.execute({
    callId: ToolCallId('c1'), name: 'preview_change', arguments: args, agent: AGENT, signal: new AbortController().signal,
  })
  return { ctx, propose, request, call }
}

function textOf(result: ToolExecutionResult): string {
  return result.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('')
}

describe('preview_change', () => {
  it('hands the edits over and tells the agent what the user can compare', async () => {
    const { propose, call } = await mount()
    const result = await call({
      title: 'Green', summary: 'Turns green.', command: 'npm run dev -- --port {port}', directory: 'web', page: '/pricing', based_on: 'p0',
      edits: [
        { file_path: 'a.css', old_string: 'blue', new_string: 'green', replace_all: true },
        { file_path: 'b.css', content: 'x' }, { file_path: 'c.css', delete: true },
      ],
    })
    expect(result).toMatchObject({ isError: false, meta: { proposal: 'p1' } })
    expect(propose.mock.calls[0]?.[0]).toMatchObject({
      agent: AGENT, title: 'Green', summary: 'Turns green.', basedOn: 'p0', realData: false,
      app: { command: 'npm run dev -- --port {port}', directory: 'web', page: '/pricing' },
      edits: [
        { path: 'a.css', oldText: 'blue', newText: 'green', replaceAll: true }, { path: 'b.css', content: 'x' }, { path: 'c.css', delete: true },
      ],
    })
    expect(textOf(result)).toContain('Proposal p1 is open: the user can compare /pricing Before and After. The project is unchanged.')
    expect(textOf(result)).toContain('desktop: 12.3% of the page changes; mobile: under 0.1% of the page changes.')
  })

  it('treats the project as a folder of files without a command', async () => {
    const { propose, call } = await mount()
    await call({ title: 'a', summary: 'b', command: ' ', edits: [{ file_path: 'a', content: 'x' }] })
    expect(propose.mock.calls[0]?.[0].app).toEqual({ directory: '.', page: '/' })
    await call({ title: 'a', summary: 'b', edits: [{ file_path: 'a', content: 'x' }] })
    expect(propose.mock.calls[1]?.[0].app).toEqual({ directory: '.', page: '/' })
  })

  it('passes on why a proposal could not be made', async () => {
    const { call } = await mount(new Error('a.css does not exist'))
    const result = await call({ title: 'a', summary: 'b', edits: [] })
    expect(result.isError).toBe(true)
    expect(textOf(result)).toContain('a.css does not exist')
  })

  it('keeps pointing at a proposal that could not be shown', async () => {
    const { call } = await mount(new ProposalBuildError({ ...PROPOSAL, state: 'failed', views: [] }, 'The app did not start: port in use'))
    const result = await call({ title: 'a', summary: 'b', edits: [] })
    expect(result).toMatchObject({ isError: false, meta: { proposal: 'p1' } })
    expect(textOf(result)).toBe('Proposal p1 could not be shown. The project is unchanged. The app did not start: port in use')
  })

  it('needs an agent session', async () => {
    const { ctx, propose } = await mount()
    const result = await ctx.tools.execute({
      callId: ToolCallId('c2'), name: 'preview_change', arguments: { title: 'a', summary: 'b', edits: [], env_files: true },
      signal: new AbortController().signal,
    })
    expect(result.isError).toBe(true)
    expect(propose).not.toHaveBeenCalled()
  })

  it('asks the user before the copies hold the private settings', async () => {
    const args = { title: 'a', summary: 'b', edits: [], env_files: true }
    const allowed = await mount(undefined, 'allowed-once')
    await allowed.call(args)
    expect(allowed.request).toHaveBeenCalledWith(expect.objectContaining({ agent: AGENT, toolName: 'preview_change', reasonCode: 'proposal.realData', risk: 'high' }))
    expect(allowed.propose.mock.calls[0]?.[0].realData).toBe(true)
    for (const outcome of ['rejected', undefined]) {
      const refused = await mount(undefined, outcome)
      expect(textOf(await refused.call(args))).toContain('did not allow the preview to use the .env files')
      expect(refused.propose).not.toHaveBeenCalled()
    }
  })

  it('tells the agent when to show a change and when to ask', async () => {
    const { ctx } = await mount()
    const prompt = await ctx.systemPrompt.assemble()
    expect(JSON.stringify(prompt)).toContain('Showing a visual change before making it')
  })
})

describe('describeOutcome', () => {
  it('says when nothing can be seen, when the page is empty, and what broke', () => {
    const views = PROPOSAL.views.map(view => ({ ...view, changed: 0 }))
    const text = describeOutcome({ proposal: { ...PROPOSAL, views }, page: { ...REPORT, text: '', newErrors: ['x is not defined'] } })
    expect(text).toContain('desktop: nothing changes; mobile: nothing changes.')
    expect(text).toContain('Before and After look the same on this page.')
    expect(text).toContain('(no visible text)')
    expect(text).toContain('Errors that appear only with your edits:\n- x is not defined')
  })
})
