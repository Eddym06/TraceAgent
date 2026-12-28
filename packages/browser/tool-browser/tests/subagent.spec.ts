/** A subagent's browser: whose access decides its questions, and when it closes. No Chromium starts here. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import * as BrowserPlugin from '../src/index.ts'
import * as BrowserService from '../src/service.ts'

interface FakeAgent { readonly session: { readonly id: string; readonly header: { origin?: 'subagent'; parentSession?: string } } }

const agent = (id: string, parentSession?: string, origin: 'subagent' | undefined = parentSession === undefined ? undefined : 'subagent'): FakeAgent =>
  ({ session: { id, header: { ...origin === undefined ? {} : { origin }, ...parentSession === undefined ? {} : { parentSession } } } })

let ctx: Context
beforeEach(() => { ctx = new Context() })
afterEach(async () => { vi.useRealTimers(); await ctx.fiber.dispose() })

describe('the questions of a subagent that browses', () => {
  /** Open an outside site as `who`; the page load itself is replaced. */
  async function opens(who: FakeAgent, others: FakeAgent[], modes: Record<string, string>, policy: 'ask' | 'never'): Promise<'asked' | 'ran'> {
    let asked = false
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    ctx.provide('sandboxPolicy', { resolve: ({ session }: { session: { id: string } }) => ({ mode: modes[session.id] ?? 'read-only' }) } as never)
    ctx.provide('approval', { effectivePolicy: () => policy, request: async () => { asked = true; return 'denied' } } as never)
    ctx.provide('agents', { get: (id: string) => others.find(({ session }) => session.id === id) } as never)
    await ctx.plugin(LocalFileSystem)
    await ctx.plugin(BrowserService, { recordToDisk: false })
    await ctx.plugin(BrowserPlugin)
    vi.spyOn(ctx.browser.manager, 'session').mockRejectedValue(new Error('the browser was reached'))
    const result = await ctx.tools.execute({
      callId: ToolCallId('c1'), name: 'browser_navigate', arguments: { url: 'https://example.com' }, signal: new AbortController().signal, agent: who,
    } as never)
    const reached = result.content.some(block => block.type === 'text' && block.text.includes('the browser was reached'))
    expect(reached).toBe(!asked)
    return asked ? 'asked' : 'ran'
  }

  const open = 'danger-full-access'

  it('do not arise when the agent that leads it has full access and nobody would be asked', async () => {
    expect(await opens(agent('child', 'lead'), [agent('lead')], { lead: open }, 'never')).toBe('ran')
  })

  it('follow the first agent of the chain, not a subagent in between', async () => {
    expect(await opens(agent('grandchild', 'child'), [agent('child', 'lead'), agent('lead')], { lead: open }, 'never')).toBe('ran')
  })

  it('reach the user when the session asks, as in Manual mode', async () => {
    expect(await opens(agent('child', 'lead'), [agent('lead')], { lead: open }, 'ask')).toBe('asked')
  })

  it.each([
    ['a lead without full access', agent('child', 'lead'), [agent('lead')]],
    ['a lead that is gone', agent('child', 'lead'), []],
    ['a subagent with no recorded lead', agent('child', undefined, 'subagent'), []],
    ['a top-level agent', agent('child'), []],
  ])('are not skipped for %s', async (_name, who, others) => {
    expect(await opens(who, others, {}, 'never')).toBe('asked')
  })
})

describe('the browser of a subagent that stopped', () => {
  async function boot(subagentIdleMinutes?: number) {
    await ctx.plugin(BrowserService, { recordToDisk: false, ...subagentIdleMinutes === undefined ? {} : { subagentIdleMinutes } })
    const { manager } = ctx.browser
    vi.useFakeTimers()
    const browser = { userControl: false }
    const closed: string[] = []
    vi.spyOn(manager, 'closeSession').mockImplementation(async (id) => { closed.push(id); manager.sessions.delete(id) })
    for (const id of ['child', 'lead']) manager.sessions.set(id, browser as never)
    const status = (who: FakeAgent, value: 'idle' | 'running'): void => { ctx.emit('agent/status', { agent: who, status: value } as never) }
    return { browser, closed, status, manager }
  }
  const child = agent('child', 'lead')

  it('closes after two minutes, and a lead\'s stays', async () => {
    const { closed, status } = await boot()
    status(child, 'idle')
    status(agent('lead'), 'idle')
    vi.advanceTimersByTime(119_000)
    expect(closed).toEqual([])
    vi.advanceTimersByTime(1_000)
    expect(closed).toEqual(['child'])
    status(child, 'idle')
    vi.advanceTimersByTime(600_000)
    expect(closed).toEqual(['child'])
  })

  it('stays while the subagent works again, and while the user drives it', async () => {
    const { browser, closed, status } = await boot(1)
    status(child, 'idle')
    status(child, 'running')
    vi.advanceTimersByTime(600_000)
    expect(closed).toEqual([])
    browser.userControl = true
    status(child, 'idle')
    vi.advanceTimersByTime(60_000)
    expect(closed).toEqual([])
    browser.userControl = false
    vi.advanceTimersByTime(60_000)
    expect(closed).toEqual(['child'])
  })

  it('waits the same when the subagent leaves memory, which it does after each report', async () => {
    const { closed, status } = await boot()
    const gone = (who: FakeAgent): void => { ctx.emit('agent/disposed', { agent: who } as never) }
    gone(child)
    gone(agent('lead'))
    vi.advanceTimersByTime(60_000)
    status(child, 'running')
    vi.advanceTimersByTime(600_000)
    expect(closed).toEqual([])
    gone(child)
    vi.advanceTimersByTime(120_000)
    expect(closed).toEqual(['child'])
    gone(child)
    vi.advanceTimersByTime(600_000)
    expect(closed).toEqual(['child'])
  })

  it('is left to the service when that ends first', async () => {
    const { closed, status } = await boot()
    status(child, 'idle')
    await ctx.fiber.dispose()
    closed.length = 0
    vi.advanceTimersByTime(600_000)
    expect(closed).toEqual([])
    ctx = new Context()
  })
})
