import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { agentEvents } from '@eddym06/traceagent-agent'
import type { Agent } from '@eddym06/traceagent-agent'
import { AgentMemoryStore, GLOBAL_MEMORY_SCOPE } from '@eddym06/traceagent-agent-memory'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@eddym06/traceagent-agent-loop-testkit'
import { ToolCallId } from '@eddym06/traceagent-llm'
import { SessionId } from '@eddym06/traceagent-session'
import Storage from '@eddym06/traceagent-storage'
import { DomainFacility } from '@eddym06/traceagent-storage-domain'
import { defineTool } from '@eddym06/traceagent-tools'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import EnvyLockService, { VAULT_FOLDER } from '../src/index.ts'
import type {
  Config, EnvyLockAnswer, EnvyLockAsk, EnvyLockOutcome, EnvyLockRequest, EnvyLockRequestEvent,
} from '../src/index.ts'

const disposers: (() => Promise<void> | void)[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

function ask(name: string, overrides: Partial<EnvyLockAsk> = {}): EnvyLockAsk {
  return { name, label: `Label of ${name}`, purpose: `Purpose of ${name}.`, scope: 'workspace', hosts: [], optional: false, ...overrides }
}

function typed(values: Record<string, string>, commands: 'ask' | 'allow' = 'ask'): EnvyLockAnswer {
  return { kind: 'submitted', commands, values: Object.entries(values).map(([name, value]) => ({ name, value })) }
}

/** Show a form and wait for the way it ends. */
async function ending(m: Mounted, request: EnvyLockRequest): Promise<EnvyLockOutcome> {
  return (await m.vault.request(request)).outcome
}

interface Mounted {
  readonly ctx: Context
  readonly vault: EnvyLockService
  readonly forms: EnvyLockRequestEvent[]
  answer: EnvyLockAnswer | ((request: EnvyLockRequestEvent) => Promise<EnvyLockAnswer>)
  agent(cwd: string): Promise<Agent>
}

type MountOptions = Config & { home?: string; memory?: MemoryMediaPool; form?: boolean }

async function mount({ home, memory, form = true, ...config }: MountOptions = {}): Promise<Mounted> {
  let taHome = home
  if (taHome === undefined) {
    const root = mkdtempSync(join(tmpdir(), 'ta-envylock-service-'))
    disposers.push(() => { rmSync(root, { recursive: true, force: true }) })
    taHome = join(root, 'home')
  }
  const ctx = new Context()
  disposers.push(async () => { await ctx.fiber.dispose() })
  await mountAgentLoopTestDependencies(ctx)
  if (memory !== undefined) {
    await ctx.plugin(Storage)
    ctx.storage.backend.register('memory', new MemoryStorageBackend(memory))
    const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
    ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    await ctx.plugin(AgentMemoryStore)
  }
  await ctx.plugin(EnvyLockService, { taHome, ...config })
  const loop = await mountAgentLoopTestHarness(ctx)
  let count = 0
  const mounted: Mounted = {
    ctx, vault: ctx.envylock, forms: [], answer: { kind: 'declined' },
    agent: cwd => loop.create(SessionId(`s${String(count += 1)}`), {}, { cwd }),
  }
  if (form) {
    ctx.on('envylock/request', (request) => {
      mounted.forms.push(request)
      return typeof mounted.answer === 'function' ? mounted.answer(request) : Promise.resolve(mounted.answer)
    })
  }
  return mounted
}

describe('shared values from another page', () => {
  it('stores them for every workspace and fills their labels in host settings', async () => {
    const m = await mount()
    await m.vault.saveShared([{ name: 'MCP_X_KEY', label: 'X key', purpose: 'Used by X.', value: 'secret-value' }])
    expect(await m.vault.listAll()).toMatchObject([{ name: 'MCP_X_KEY', scope: 'global', label: 'X key', commands: 'ask', hosts: [] }])
    expect(await m.vault.fillShared('Bearer [EnvyLock:MCP_X_KEY]')).toBe('Bearer secret-value')
    expect(m.vault.mask('it is secret-value')).toBe('it is [EnvyLock:MCP_X_KEY]')
    await expect(m.vault.fillShared('[EnvyLock:OTHER]')).rejects.toThrow('no shared value named OTHER')
  })

  it.each([
    [{ name: 'bad name', value: 'secret-value' }, 'not an upper-case identifier'],
    [{ name: 'A_KEY', value: '' }, 'A_KEY has no value'],
    [{ name: 'A_KEY', value: 'abc' }, 'fewer than'],
  ])('refuses %j', async (item, reason) => {
    const m = await mount()
    await expect(m.vault.saveShared([{ label: 'A', purpose: 'B', ...item }])).rejects.toThrow(reason)
    expect(await m.vault.listAll()).toEqual([])
  })
})

describe('EnvyLockService.request', () => {
  it('shows the form, stores what was typed, and describes it without the value', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    m.answer = typed({ API_KEY: 'fake-value-1', EXTRA: '', FORGED: 'not-on-the-form' }, 'allow')
    const outcome = await ending(m, {
      agent, reason: ' to test ',
      items: [ask('API_KEY', { label: ' Key ', hosts: [' API.Example.com ', 'api.example.com'] }), ask('EXTRA', { optional: true })],
    })
    expect(m.forms[0]).toMatchObject({
      reason: 'to test', minLength: 6, protection: m.vault.protection,
      items: [
        { name: 'API_KEY', label: 'Key', hosts: ['api.example.com'], newHosts: ['api.example.com'], stored: false, commands: 'ask' },
        { name: 'EXTRA', optional: true },
      ],
    })
    expect(outcome).toMatchObject({ kind: 'saved', saved: [{ name: 'API_KEY', commands: 'allow' }], skipped: ['EXTRA'] })
    const listed = await m.vault.list(agent)
    expect(listed).toMatchObject([{ name: 'API_KEY', workspace: '/work', hosts: ['api.example.com'] }])
    expect(JSON.stringify([outcome, listed, await m.vault.listAll()])).not.toContain('fake-value-1')
    expect((await m.vault.open(agent, ['API_KEY'])).map(entry => entry.value)).toEqual(['fake-value-1'])
    await expect(m.vault.open(agent, ['API_KEY', 'EXTRA', 'FORGED'])).rejects.toMatchObject({ code: 'NOT_STORED', message: expect.stringContaining('EXTRA, FORGED') as string })
  })

  it('replaces a value, resets what the old one could reach, and keeps it when the field stays empty', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    m.answer = typed({ API_KEY: 'fake-value-1' })
    await ending(m, { agent, reason: 'first', items: [ask('API_KEY', { hosts: ['one.example.com'] })] })
    const [first] = await m.vault.list(agent)

    m.answer = typed({ API_KEY: '' })
    await ending(m, { agent, reason: 'another host', items: [ask('API_KEY', { hosts: ['two.example.com'] })] })
    expect(m.forms[1]?.items[0]).toMatchObject({ stored: true, newHosts: ['two.example.com'] })
    const [kept] = await m.vault.open(agent, ['API_KEY'])
    expect(kept).toMatchObject({ value: 'fake-value-1', info: { hosts: ['one.example.com', 'two.example.com'], createdAt: first?.createdAt } })

    m.answer = typed({ API_KEY: 'fake-value-2' })
    await ending(m, { agent, reason: 'replace', items: [ask('API_KEY', { hosts: ['two.example.com'] })] })
    const [replaced] = await m.vault.open(agent, ['API_KEY'])
    expect(replaced).toMatchObject({ value: 'fake-value-2', info: { hosts: ['two.example.com'] } })
    // A program started with the old value may still print it.
    expect(m.vault.mask('x fake-value-2 y fake-value-1 z')).toBe('x [EnvyLock:API_KEY] y [EnvyLock:API_KEY] z')
  })

  it('keeps a workspace value in its workspace and prefers it to a shared one of the same name', async () => {
    const m = await mount()
    const here = await m.agent('/here')
    const there = await m.agent('/there')
    m.answer = typed({ API_KEY: 'fake-local-value', B_KEY: 'fake-other-value' })
    await ending(m, { agent: here, reason: 'local', items: [ask('B_KEY'), ask('API_KEY')] })
    m.answer = typed({ API_KEY: 'fake-shared-value' })
    await ending(m, { agent: here, reason: 'shared', items: [ask('API_KEY', { scope: 'global' })] })
    expect((await m.vault.open(here, ['API_KEY']))[0]?.value).toBe('fake-local-value')
    expect((await m.vault.open(there, ['API_KEY']))[0]?.value).toBe('fake-shared-value')
    expect((await m.vault.list(here)).map(info => info.name)).toEqual(['API_KEY', 'B_KEY'])
    expect((await m.vault.list(there)).map(info => info.name)).toEqual(['API_KEY'])
    expect((await m.vault.listAll()).map(info => `${info.name}@${info.workspace ?? '*'}`)).toEqual(['API_KEY@*', 'API_KEY@/here', 'B_KEY@/here'])
  })

  it('accepts a session without a workspace folder', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    vi.spyOn(agent.session, 'header', 'get').mockReturnValue({ ...agent.session.header, cwd: undefined } as never)
    m.answer = typed({ API_KEY: 'fake-value-1' })
    await ending(m, { agent, reason: 'test', items: [ask('API_KEY')] })
    expect(await m.vault.list(agent)).toMatchObject([{ workspace: '' }])
  })

  it('reports a declined form and stores nothing', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    expect(await ending(m, { agent, reason: 'test', items: [ask('API_KEY')] })).toEqual({ kind: 'declined' })
    expect(await m.vault.listAll()).toEqual([])
    // An answer that leaves a field out counts as an empty field.
    m.answer = typed({})
    expect(await ending(m, { agent, reason: 'test', items: [ask('API_KEY')] })).toEqual({ kind: 'saved', saved: [], skipped: ['API_KEY'] })
  })

  it('refuses a value too short to hide, and saves nothing from that form', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    m.answer = typed({ GOOD: 'fake-value-1', PIN: '1234' })
    const failure = ending(m, { agent, reason: 'test', items: [ask('GOOD'), ask('PIN')] })
    expect(await failure).toMatchObject({ kind: 'failed', answered: true, message: expect.not.stringContaining('1234') as string })
    expect(await m.vault.listAll()).toEqual([])
  })

  it.each([
    ['an empty reason', ' ', [ask('KEY')]],
    ['no values', 'why', []],
    ['more values than one form shows', 'why', [ask('A'), ask('B'), ask('C')]],
    ['a name a shell cannot use', 'why', [ask('api-key')]],
    ['a variable that steers programs', 'why', [ask('PATH')]],
    ['a harness variable', 'why', [ask('TA_HOME')]],
    ['one name twice', 'why', [ask('A'), ask('A')]],
    ['an empty label', 'why', [ask('A', { label: ' ' })]],
    ['an empty purpose', 'why', [ask('A', { purpose: '' })]],
    ['a host with a path', 'why', [ask('A', { hosts: ['api.example.com/v1'] })]],
  ])('refuses %s before showing anything', async (_label, reason, items) => {
    const m = await mount({ maxItems: 2 })
    const agent = await m.agent('/work')
    await expect(ending(m, { agent, reason, items })).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    expect(m.forms).toEqual([])
  })

  it('refuses an agent that works for another agent', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    vi.spyOn(m.ctx.agents, 'roots').mockReturnValue([])
    await expect(ending(m, { agent, reason: 'test', items: [ask('A')] })).rejects.toMatchObject({ code: 'DELEGATED_CALLER' })
  })

  it('says so when no window can show the form', async () => {
    const m = await mount({ form: false })
    const agent = await m.agent('/work')
    await expect(ending(m, { agent, reason: 'test', items: [ask('A')] })).rejects.toMatchObject({ code: 'NO_FORM' })
  })

  it('says that a form broke before anyone answered it', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    m.answer = () => Promise.reject(new Error('the window broke'))
    expect(await ending(m, { agent, reason: 'test', items: [ask('A')] })).toEqual({ kind: 'failed', message: 'the window broke', answered: false })
    expect(m.vault.waiting(agent)).toBe(false)
  })
})

describe('forms while the agent works', () => {
  /** A user who answers when the test says so. */
  function patient(m: Mounted): { next: () => PromiseWithResolvers<EnvyLockAnswer> } {
    const open: PromiseWithResolvers<EnvyLockAnswer>[] = []
    m.answer = (request) => {
      const reply = Promise.withResolvers<EnvyLockAnswer>()
      request.signal?.addEventListener('abort', () => { reply.reject(new Error('withdrawn')) })
      open.push(reply)
      return reply.promise
    }
    return { next: () => open.shift() as PromiseWithResolvers<EnvyLockAnswer> }
  }

  const formEvents = (agent: Agent): unknown[] =>
    agent.session.snapshotEvents().filter(event => event.type === 'envylock/form').map(event => event.data)

  it('returns while the user fills the form, and keeps a second one for later', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    const user = patient(m)
    const first = await m.vault.request({ agent, reason: 'one', items: [ask('A')] })
    const second = await m.vault.request({ agent, reason: 'two', items: [ask('B')] })
    expect(first.names).toEqual(['A'])
    expect(m.vault.waiting(agent)).toBe(true)
    expect(m.forms.map(form => form.reason)).toEqual(['one'])
    await expect(m.vault.request({ agent, reason: 'again', items: [ask('B')] })).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    user.next().resolve(typed({ A: 'fake-value-1' }))
    expect(await first.outcome).toMatchObject({ kind: 'saved' })
    await vi.waitFor(() => { expect(m.forms.map(form => form.reason)).toEqual(['one', 'two']) })
    expect(m.vault.waiting(agent)).toBe(true)
    user.next().resolve({ kind: 'declined' })
    expect(await second.outcome).toEqual({ kind: 'declined' })
    expect(m.vault.waiting(agent)).toBe(false)
    expect(formEvents(agent)).toEqual([
      { names: ['A'], open: true }, { names: ['B'], open: true }, { names: ['A'], open: false }, { names: ['B'], open: false },
    ])
    expect(m.vault.takeLost(agent)).toEqual([])
  })

  it('closes every open form at once and stores nothing, not even an answer on its way', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    const user = patient(m)
    const first = await m.vault.request({ agent, reason: 'one', items: [ask('A')] })
    const second = await m.vault.request({ agent, reason: 'two', items: [ask('B')] })
    user.next().resolve(typed({ A: 'fake-value-1' }))
    expect(m.vault.close(agent)).toEqual([['A'], ['B']])
    expect(m.vault.close(agent)).toEqual([])
    expect(await Promise.all([first.outcome, second.outcome])).toEqual([{ kind: 'closed' }, { kind: 'closed' }])
    expect(m.forms).toHaveLength(1)
    expect(await m.vault.listAll()).toEqual([])
    expect(m.vault.close(agent)).toEqual([])
  })

  it('does not close a form the user already submitted', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    m.answer = typed({ A: 'fake-value-1' })
    const reached: PromiseWithResolvers<void> = Promise.withResolvers()
    const gate: PromiseWithResolvers<void> = Promise.withResolvers()
    const memory = { list: () => [], forget: vi.fn(), remember: async () => { reached.resolve(); await gate.promise; return { id: 'n1' } } }
    m.ctx.provide('agentMemory', memory as never)
    const form = await m.vault.request({ agent, reason: 'one', items: [ask('A')] })
    await reached.promise
    expect(m.vault.waiting(agent)).toBe(true)
    expect(m.vault.close(agent)).toEqual([])
    gate.resolve()
    expect(await form.outcome).toMatchObject({ kind: 'saved' })
  })

  it('remembers a form that its session was closed with, and reports it once', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    patient(m)
    const form = await m.vault.request({ agent, reason: 'one', items: [ask('A')] })
    const other = await m.agent('/other')
    await m.vault.request({ agent: other, reason: 'one', items: [ask('A')] })
    agentEvents(m.ctx, agent).emit('agent/disposed', {})
    expect(await form.outcome).toEqual({ kind: 'closed' })
    expect(m.vault.waiting(other)).toBe(true)
    expect(formEvents(agent)).toEqual([{ names: ['A'], open: true }])
    expect(m.vault.takeLost(agent)).toEqual(['A'])
    expect(m.vault.takeLost(agent)).toEqual([])
  })

  it('withdraws its forms when it unloads', async () => {
    const m = await mount()
    const agent = await m.agent('/work')
    patient(m)
    const form = await m.vault.request({ agent, reason: 'one', items: [ask('A')] })
    await m.ctx.fiber.dispose()
    expect(await form.outcome).toMatchObject({ kind: 'closed' })
  })
})

describe('memory notes', () => {
  it('keeps one note per notebook with names and purposes, and drops it with the last value', async () => {
    const m = await mount({ memory: new MemoryMediaPool() })
    const agent = await m.agent('/work')
    m.answer = typed({ A_KEY: 'fake-value-a', B_KEY: 'fake-value-b' })
    await ending(m, { agent, reason: 'test', items: [ask('A_KEY'), ask('B_KEY', { scope: 'global' })] })
    m.answer = typed({ C_KEY: 'fake-value-c' })
    await ending(m, { agent, reason: 'test', items: [ask('C_KEY')] })

    const local = m.ctx.agentMemory.list('/work')
    expect(local).toHaveLength(1)
    expect(local[0]?.text).toContain('- A_KEY: Label of A_KEY. Purpose of A_KEY.\n- C_KEY:')
    expect(m.ctx.agentMemory.list(GLOBAL_MEMORY_SCOPE)[0]?.text).toContain('B_KEY')
    expect(JSON.stringify([local, m.ctx.agentMemory.list(GLOBAL_MEMORY_SCOPE)])).not.toContain('fake-value')

    expect(await m.vault.remove({ name: 'A_KEY', scope: 'workspace', workspace: '/work' })).toBe(true)
    expect(m.ctx.agentMemory.list('/work')[0]?.text).not.toContain('A_KEY')
    expect(await m.vault.remove({ name: 'C_KEY', scope: 'workspace', workspace: '/work' })).toBe(true)
    expect(m.ctx.agentMemory.list('/work')).toEqual([])
    expect(await m.vault.remove({ name: 'C_KEY', scope: 'workspace', workspace: '/work' })).toBe(false)
  })

  it('writes a new note after someone deleted the old one, and does not mind deleting without one', async () => {
    const m = await mount({ memory: new MemoryMediaPool() })
    const agent = await m.agent('/work')
    m.answer = typed({ A_KEY: 'fake-value-a' })
    await ending(m, { agent, reason: 'test', items: [ask('A_KEY')] })
    const drop = (): Promise<unknown> => m.ctx.agentMemory.forget('/work', m.ctx.agentMemory.list('/work')[0]?.id ?? '')
    await drop()
    await ending(m, { agent, reason: 'again', items: [ask('A_KEY')] })
    expect(m.ctx.agentMemory.list('/work')).toHaveLength(1)
    await drop()
    expect(await m.vault.remove({ name: 'A_KEY', scope: 'workspace', workspace: '/work' })).toBe(true)
  })

  it('shortens a long list instead of failing to note it', async () => {
    const m = await mount({ memory: new MemoryMediaPool() })
    const agent = await m.agent('/work')
    const names = Array.from({ length: 10 }, (_, index) => `KEY_${String(index)}`)
    m.answer = typed(Object.fromEntries(names.map(name => [name, `fake-value-${name}`])))
    await ending(m, { agent, reason: 'test', items: names.map(name => ask(name, { purpose: 'p'.repeat(300) })) })
    expect(m.ctx.agentMemory.list('/work')[0]?.text).toMatch(/- and \d more; see envylock_list$/)
  })

  it('saves the value and says why the note failed', async () => {
    const m = await mount({ memory: new MemoryMediaPool() })
    const agent = await m.agent('/work')
    vi.spyOn(m.ctx.agentMemory, 'remember').mockRejectedValue(new Error('the notebook is full'))
    m.answer = typed({ A_KEY: 'fake-value-a' })
    const outcome = await ending(m, { agent, reason: 'test', items: [ask('A_KEY')] })
    expect(outcome).toMatchObject({ kind: 'saved', saved: [{ name: 'A_KEY' }], memoryProblem: 'the notebook is full' })
    expect(await m.vault.list(agent)).toHaveLength(1)
  })
})

describe('masking and the vault folder', () => {
  interface WithTools extends Mounted {
    call(args: Record<string, unknown>): Promise<{ isError: boolean; text: string }>
  }

  async function withTools(config: MountOptions = {}): Promise<WithTools> {
    const m = await mount(config)
    m.ctx.tools.register(defineTool({
      name: 'echo',
      description: 'Return or throw a text.',
      parameters: {
        text: { type: 'string' }, fail: { type: 'boolean' }, file_path: { type: 'string' },
        edits: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { path: { type: 'string' }, note: { type: 'string' } } } },
        paths: { type: 'array', items: { type: 'string' } },
      },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      execute: args => args.fail === true ? Promise.reject(new Error(args.text)) : Promise.resolve(args.text ?? ''),
    }))
    return Object.assign(m, {
      async call(args: Record<string, unknown>) {
        const result = await m.ctx.tools.execute({
          callId: ToolCallId('c1'), name: 'echo', arguments: args, signal: new AbortController().signal,
        })
        const text = result.content.map(block => block.type === 'text' ? block.text : '').join('')
        return { isError: result.isError, text: result.isError ? `${text}|${result.error.message}` : text }
      },
    })
  }

  it('masks a value in results and in errors, and leaves the rest as it was', async () => {
    const m = await withTools()
    const agent = await m.agent('/work')
    m.answer = typed({ API_KEY: 'fake-value-1' })
    await ending(m, { agent, reason: 'test', items: [ask('API_KEY')] })
    expect(await m.call({ text: 'got fake-value-1 back' })).toEqual({ isError: false, text: 'got [EnvyLock:API_KEY] back' })
    const failed = await m.call({ text: 'bad fake-value-1 here', fail: true })
    expect(failed.isError).toBe(true)
    expect(failed.text).not.toContain('fake-value-1')
    expect(failed.text).toContain('[EnvyLock:API_KEY]')
    expect(await m.call({ text: 'ordinary' })).toEqual({ isError: false, text: 'ordinary' })
    expect((await m.call({ text: 'ordinary failure', fail: true })).text).toContain('ordinary failure')
  })

  it('masks a value another TraceAgent process stored a moment ago, and the vault\'s own key', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ta-envylock-shared-'))
    disposers.push(() => { rmSync(root, { recursive: true, force: true }) })
    const first = await withTools({ home: root })
    const second = await mount({ home: root })
    second.answer = typed({ API_KEY: 'fake-value-1' })
    await ending(second, { agent: await second.agent('/elsewhere'), reason: 'test', items: [ask('API_KEY')] })
    expect((await first.call({ text: 'got fake-value-1 back' })).text).toBe('got [EnvyLock:API_KEY] back')
    const { readFileSync } = await import('node:fs')
    const stored = JSON.parse(readFileSync(join(root, VAULT_FOLDER, 'key.json'), 'utf8')) as { protection: string; key: string }
    if (stored.protection === 'key-file') {
      expect((await first.call({ text: `key ${stored.key} end` })).text).toBe('key [EnvyLock:vault key] end')
    }
  })

  it('lets unrelated tools work with a damaged vault, warning once', async () => {
    const m = await withTools()
    const agent = await m.agent('/work')
    m.answer = typed({ API_KEY: 'fake-value-1' })
    await ending(m, { agent, reason: 'test', items: [ask('API_KEY')] })
    const root = (m.vault as unknown as { vault: { folder: string } }).vault.folder
    writeFileSync(join(root, 'vault.json'), '{ damaged')
    const warn = vi.spyOn((m.vault as unknown as { ctx: Context }).ctx.logger, 'warn').mockImplementation(() => {})
    // What this process already knew stays hidden.
    expect((await m.call({ text: 'got fake-value-1 back' })).text).toBe('got [EnvyLock:API_KEY] back')
    expect((await m.call({ text: 'ordinary' })).text).toBe('ordinary')
    expect(warn.mock.calls.length).toBeLessThanOrEqual(1)
    await expect(m.vault.list(agent)).rejects.toThrow(/cannot open its vault/)
  })

  it.each([
    ['a file argument', (folder: string) => ({ file_path: join(folder, 'vault.json') })],
    ['a path with doubled or mixed separators', () => ({ file_path: `C:\\\\Users\\\\me//.ta\\${VAULT_FOLDER}\\key.json` })],
    ['a nested path', (folder: string) => ({ edits: [{ path: folder }] })],
    ['a list of paths', (folder: string) => ({ paths: ['/work/a', folder] })],
    ['a path that climbs into it', (folder: string) => ({ file_path: join(folder, '..').concat('/x/../', VAULT_FOLDER, '/key.json') })],
  ])('refuses a call that names the vault folder in %s', async (_label, args) => {
    const m = await withTools()
    const { folder } = (m.vault as unknown as { vault: { folder: string } }).vault
    const result = await m.call(args(folder))
    expect(result.isError).toBe(true)
    expect(result.text).toContain('the EnvyLock folder is private')
  })

  it('lets a text mention the folder', async () => {
    const m = await withTools()
    expect(await m.call({ text: `see ~/.ta/${VAULT_FOLDER}`, edits: [{ note: VAULT_FOLDER, path: '/work/readme.md' }] }))
      .toEqual({ isError: false, text: `see ~/.ta/${VAULT_FOLDER}` })
  })
})
