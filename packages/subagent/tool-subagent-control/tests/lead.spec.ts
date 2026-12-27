import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@eddym06/cordis'
import { descendantsOf, registerLeadTools } from '../src/lead.ts'

interface FakeAgent {
  id: string
  status: string
  ctx: { tools: { restrict: ReturnType<typeof vi.fn> } }
}

function agent(id: string): FakeAgent {
  return { id, status: 'idle', ctx: { tools: { restrict: vi.fn(() => vi.fn()) } } }
}

/** lead -> child -> grandchild, plus an unrelated peer of the lead. */
function setup() {
  const lead = agent('lead')
  const child = agent('child')
  const grandchild = agent('grandchild')
  const peer = agent('peer')
  const owners = new Map<FakeAgent, FakeAgent | undefined>([[lead, undefined], [child, lead], [grandchild, child], [peer, undefined]])
  const live = new Set<FakeAgent>(owners.keys())
  const agents = {
    list: () => [...live],
    get: (id: string) => [...live].find(candidate => candidate.id === id),
    isOwnedBy: (id: string, owner: FakeAgent) => owners.get([...live].find(candidate => candidate.id === id)!) === owner,
  }
  const tools = new Map<string, { execute: (args: unknown, exec: unknown) => Promise<{ text: string }> }>()
  const drain = vi.fn(async (_parent: FakeAgent, ids: string[]) => { for (const id of ids) live.delete(agents.get(id)!) })
  const interrupt = vi.fn()
  const ctx = {
    get: (name: string) => (name === 'agents' ? agents : undefined),
    tools: { register: (definition: { name: string; execute: never }) => { tools.set(definition.name, definition) } },
    subagents: { interrupt, drainContinuableChildren: drain },
  } as unknown as Context
  registerLeadTools(ctx)
  const run = (name: string, args: unknown, caller: FakeAgent) => tools.get(name)!.execute(args, { agent: caller })
  return { lead, child, grandchild, peer, ctx, run, drain, interrupt }
}

describe('lead agent tools', () => {
  it('lists only agents deployed by the caller, with depth', async () => {
    const { ctx, lead, peer, run } = setup()
    expect(descendantsOf(ctx, lead as never).map(entry => [entry.agent.id, entry.depth])).toEqual([['child', 1], ['grandchild', 2]])
    expect((await run('agent_status', {}, lead)).text).toBe('- child [idle]\n  - grandchild [idle]')
    expect((await run('agent_status', {}, peer)).text).toBe('You have not deployed any agent.')
  })

  it('says what a running agent is doing, from its open turn only', async () => {
    const { child, grandchild, lead, run } = setup()
    const log = (events: { type: string; data?: unknown }[]) => ({ seq: events.length, eventAt: (seq: number) => events[seq] })
    child.status = 'running'
    const events = [
      { type: 'step/start' }, { type: 'turn/start' }, { type: 'step/start' },
      { type: 'tool/call', data: { name: 'read', arguments: '{}' } }, { type: 'step/start' },
      { type: 'tool/call', data: { name: 'bash', arguments: `{"command":\n"${'x'.repeat(200)}"}` } },
      { type: 'approval/asked', data: { toolName: 'bash' } },
    ]
    Object.assign(child, { session: log(events) })
    grandchild.status = 'running'
    Object.assign(grandchild, { session: log([{ type: 'turn/start' }]) })
    const first = (await run('agent_status', {}, lead)).text
    expect(first).toContain('child [running] step 2, latest call: bash {"command": "xxx')
    expect(first).toContain('…, waiting for approval of bash\n  - grandchild [running]')
    Object.assign(child, { session: log([...events, { type: 'approval/decided', data: {} }]) })
    expect((await run('agent_status', {}, lead)).text).not.toContain('waiting for approval')
  })

  it('restricts and lifts the tools of a deployed agent', async () => {
    const { lead, grandchild, run } = setup()
    const lift = vi.fn()
    grandchild.ctx.tools.restrict.mockReturnValueOnce(lift)
    expect((await run('agent_restrict', { agent_id: 'grandchild', deny: ['bash'] }, lead)).text).toContain('restricted(deny: bash)')
    expect(grandchild.ctx.tools.restrict).toHaveBeenCalledWith({ deny: ['bash'] })
    expect((await run('agent_status', {}, lead)).text).toContain('grandchild [idle] restricted(deny: bash)')
    await run('agent_restrict', { agent_id: 'grandchild', lift: true }, lead)
    expect(lift).toHaveBeenCalledOnce()
    await expect(run('agent_restrict', { agent_id: 'grandchild' }, lead)).rejects.toThrow('allow and/or deny')
  })

  it('refuses agents the caller did not deploy', async () => {
    const { lead, child, peer, run } = setup()
    await expect(run('agent_restrict', { agent_id: 'peer', deny: ['bash'] }, lead)).rejects.toThrow('not one of the agents you deployed')
    await expect(run('agent_delete', { agent_id: 'lead' }, child)).rejects.toThrow('not one of the agents you deployed')
    await expect(run('agent_delete', { agent_id: 'child' }, peer)).rejects.toThrow('not one of the agents you deployed')
  })

  it('deletes through the direct parent of a deeper agent', async () => {
    const { lead, child, run, drain, interrupt } = setup()
    expect((await run('agent_delete', { agent_id: 'grandchild' }, lead)).text).toBe('Agent grandchild was removed.')
    expect(interrupt).toHaveBeenCalledWith('grandchild', { kind: 'ancestor', agent: lead })
    expect(drain).toHaveBeenCalledWith(child, ['grandchild'])
  })
})
