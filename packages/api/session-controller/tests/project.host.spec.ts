/** Moving a conversation into its own project: order of effects, refusals, and rollback. */

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import AgentRegistry from '@eddym06/traceagent-agent'
import type { Agent, CreateAgentOptions } from '@eddym06/traceagent-agent'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import type { UserMessage } from '@eddym06/traceagent-session'
import type { Workspace } from '@eddym06/traceagent-workspace'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiSessionAgentController } from '../src/agent.ts'
import { createSessionTestController, installSessionReadTestServices } from './test-remote.ts'
import { SessionCommandController } from '../src/commands.ts'

let base: string
let root: string
let ctx: Context

const main = SessionId('main')
const quiet = { status: 'idle', inbox: { nextTurn: [], nextStep: [] } }

/** Registry double that records what the command did to it. */
function registry() {
  const deleted: string[] = []
  const attached: SessionId[] = []
  const attach = vi.fn((sessionId: SessionId) => { attached.push(sessionId); return Promise.resolve() })
  return {
    deleted, attached, attach,
    list: () => [],
    create: vi.fn((path: string, title: string) =>
      Promise.resolve({ id: `ws-${title}`, path, title, attachSession: attach } as unknown as Workspace)),
    delete: (id: string) => { deleted.push(id); return Promise.resolve(true) },
  }
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'ta-project-')))
  root = join(base, 'quick-start')
  await mkdir(root)
  await writeFile(join(root, 'calc.html'), '<calc>')
  await writeFile(join(root, 'notes.txt'), 'notes')
  ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(AgentRegistry)
  installSessionReadTestServices(ctx)
})
afterEach(async () => {
  await ctx.fiber.dispose()
  await rm(base, { recursive: true, force: true })
})

function session(id: string, options: { cwd?: string; parent?: SessionId; subagent?: boolean; turns?: number } = {}) {
  const created = ctx.sessions.create(SessionId(id), { meta: {
    ...options.cwd === undefined ? {} : { cwd: options.cwd },
    ...options.parent === undefined ? {} : { parentSession: options.parent },
    ...options.subagent === true ? { origin: 'subagent' as const } : {},
  } })
  for (let turn = 1; turn <= (options.turns ?? 1); turn++) {
    created.append('turn/start', { turn })
    created.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  return created
}

function register(id: SessionId, overrides: object = {}): void {
  ctx.agents.register({ id, session: ctx.sessions.get(id), ctx, ...quiet, ...overrides } as unknown as Agent)
}

function mount(options: { journal?: boolean } = {}) {
  const workspaces = registry()
  const injected: UserMessage[] = []
  const created: CreateAgentOptions[] = []
  ctx.provide('workspaceRegistry', workspaces as never)
  ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'm' }) } as never)
  if (options.journal !== false) {
    const entry = (sessionId: string, path: string, existedBefore = false) => ({
      version: 1, sessionId, root, turn: 1, startedAt: 1, sealed: true, limits: [], entries: [{ path, existedBefore, size: 0 }],
    })
    const turns: Record<string, unknown[]> = {
      main: [entry('main', 'calc.html')],
      helper: [entry('helper', 'helper.txt')],
      neighbour: [entry('neighbour', 'notes.txt')],
      fork: [entry('fork', 'notes.txt', true)],
    }
    ctx.provide('workspaceChangeJournal', { list: (id: string) => Promise.resolve(turns[id] ?? []) } as never)
  }
  const create = vi.spyOn(ctx.agents, 'create').mockImplementation((request) => {
    created.push(request)
    return Promise.resolve({
      agent: { id: request.sessionId, inject: (message: UserMessage) => { injected.push(message) } } as unknown as Agent,
      dispose: () => Promise.resolve(),
    })
  })
  const { projects } = new SessionCommandController(ctx, {
    composeAgent: () => Promise.resolve({ setup: () => {} }),
    presetForObservation: () => undefined,
  } as unknown as ApiSessionAgentController, '/default')
  return { projects, workspaces, injected, created, create }
}

describe('turn a conversation into a project', () => {
  it('moves its files, seeds the new Session with every completed turn, and tells the model', async () => {
    await writeFile(join(root, 'helper.txt'), 'made by a subagent')
    session('main', { cwd: root, turns: 2 })
    session('helper', { cwd: root, parent: main, subagent: true })
    session('neighbour', { cwd: root })
    session('fork', { cwd: root, parent: main })
    session('elsewhere', { cwd: base })
    const { projects, workspaces, injected, created } = mount()

    await expect(projects.plan({ sessionId: main })).resolves.toEqual({
      parent: base, own: ['calc.html', 'helper.txt'], shared: [], incomplete: false,
    })
    const project = await projects.create({ sessionId: main, name: ' Calculadora ' })

    expect(project).toEqual({ sessionId: created[0]!.sessionId, path: join(base, 'Calculadora'), left: [] })
    expect((await readdir(project.path)).sort()).toEqual(['calc.html', 'helper.txt'])
    expect(await readdir(root)).toEqual(['notes.txt'])
    expect(created[0]).toMatchObject({
      inheritedEventCount: 4, meta: { cwd: project.path, parentSession: 'main', isSeeded: true },
    })
    expect(workspaces.create).toHaveBeenCalledWith(project.path, 'Calculadora')
    expect(workspaces.attached).toEqual([project.sessionId])
    const [part] = injected[0]!.content
    expect(part?.type === 'text' ? part.text : '').toContain(`The working directory is now ${project.path}`)
    expect(injected[0]!.source).toMatchObject({ kind: 'plugin', form: 'notice', summary: 'Working directory: Calculadora' })
  })

  it('moves the conversation alone when nothing recorded its files', async () => {
    session('main', { cwd: root })
    const { projects } = mount({ journal: false })
    await expect(projects.plan({ sessionId: main })).resolves.toEqual({ parent: base, own: [], shared: [], incomplete: true })
    const { path } = await projects.create({ sessionId: main, name: 'bare' })
    expect(await readdir(path)).toEqual([])
    expect((await readdir(root)).length).toBe(2)
  })

  it('leaves the originals when a turn starts during the move', async () => {
    session('main', { cwd: root })
    const { projects, workspaces } = mount()
    workspaces.attach.mockImplementation(() => { register(main, { status: 'running' }); return Promise.resolve() })
    await expect(projects.create({ sessionId: main, name: 'busy' })).resolves.toMatchObject({ left: ['calc.html'] })
    expect(existsSync(join(root, 'calc.html'))).toBe(true)
  })

  it('refuses a name that is unusable or taken without touching the folder in place', async () => {
    session('main', { cwd: root })
    const { projects } = mount()
    await expect(projects.create({ sessionId: main, name: 'a/b' }))
      .rejects.toMatchObject({ code: 'session/project-name-invalid', details: { name: 'a/b' } })
    await expect(projects.create({ sessionId: main, name: 'quick-start' }))
      .rejects.toMatchObject({ code: 'session/project-exists', details: { path: root } })
    expect((await readdir(root)).length).toBe(2)
  })

  it('reports a parent directory that cannot hold the project', async () => {
    session('main', { cwd: join(base, 'missing', 'folder') })
    const { projects } = mount()
    await expect(projects.create({ sessionId: main, name: 'demo' })).rejects.toMatchObject({ code: 'gateway/internal' })
  })

  it('waits for the agent and for the background jobs it owns', async () => {
    session('main', { cwd: root })
    register(main)
    let jobs = [{ ownerSession: 'main', status: 'running' }]
    ctx.provide('jobs', { list: () => jobs } as never)
    const { projects } = mount()
    const move = () => projects.create({ sessionId: main, name: 'demo' })
    await expect(move()).rejects.toMatchObject({ code: 'session/agent-busy' })
    expect(existsSync(join(base, 'demo'))).toBe(false)
    jobs = [{ ownerSession: 'main', status: 'completed' }, { ownerSession: 'other', status: 'running' }]
    await expect(move()).resolves.toMatchObject({ left: [] })
  })

  it('checks a move while the agent that asks for it is still working', async () => {
    session('main', { cwd: root })
    session('helper', { cwd: root, parent: main, subagent: true })
    register(main, { status: 'running' })
    let jobs: object[] = []
    ctx.provide('jobs', { list: () => jobs } as never)
    const { projects } = mount()
    const check = (name: string) => projects.check({ sessionId: main, name })
    await expect(check(' demo ')).resolves.toEqual({ path: join(base, 'demo') })
    expect(existsSync(join(base, 'demo'))).toBe(false)
    await expect(check('a/b')).rejects.toMatchObject({ code: 'session/project-name-invalid' })
    await expect(check('quick-start')).rejects.toMatchObject({ code: 'session/project-exists' })
    jobs = [{ ownerSession: 'main', status: 'running' }]
    await expect(check('demo')).rejects.toMatchObject({ code: 'session/agent-busy' })
    jobs = []
    register(SessionId('helper'), { status: 'running' })
    await expect(check('demo')).rejects.toMatchObject({ code: 'session/agent-busy' })
  })

  it('refuses Sessions whose files are not in a shared folder of their own', async () => {
    session('subagent', { cwd: root, parent: main, subagent: true })
    session('homeless')
    session('at-root', { cwd: '/' })
    session('main', { cwd: root })
    const { projects } = mount()
    ctx.provide('workspaceBranchViews', { get: (id: string) => Promise.resolve(id === 'main' ? {} : undefined) } as never)
    for (const [id, reason] of [['subagent', 'subagent'], ['homeless', 'no-folder'], ['at-root', 'no-folder'], ['main', 'isolated-copy']]) {
      await expect(projects.plan({ sessionId: SessionId(id!) }))
        .rejects.toMatchObject({ code: 'session/project-unavailable', details: { reason } })
    }
  })

  it('removes the new folder and its Workspace when the Session cannot be created', async () => {
    session('main', { cwd: root })
    const { projects, workspaces, create } = mount()
    create.mockRejectedValueOnce(new Error('factory failed'))
    await expect(projects.create({ sessionId: main, name: 'demo' })).rejects.toThrow('factory failed')
    expect(workspaces.deleted).toEqual(['ws-demo'])
    workspaces.create.mockRejectedValueOnce(new Error('storage failed'))
    await expect(projects.create({ sessionId: main, name: 'demo' })).rejects.toThrow('storage failed')
    expect(await readdir(base)).toEqual(['quick-start'])
    expect((await readdir(root)).length).toBe(2)
  })

  it('refuses a conversation with no completed turn', async () => {
    session('main', { cwd: root, turns: 0 })
    const { projects } = mount()
    await expect(projects.create({ sessionId: main, name: 'demo' })).rejects.toMatchObject({ code: 'session/fork-unavailable' })
    expect(existsSync(join(base, 'demo'))).toBe(false)
  })

  it('keeps both copies when the new Session cannot join its Workspace', async () => {
    session('main', { cwd: root })
    const { projects, workspaces } = mount()
    workspaces.attach.mockRejectedValue(new Error('read-only'))
    await expect(projects.create({ sessionId: main, name: 'demo' }))
      .rejects.toMatchObject({ code: 'session/workspace-attach-failed', details: { workspaceId: 'ws-demo' } })
    expect(await readdir(join(base, 'demo'))).toEqual(['calc.html'])
    expect(existsSync(join(root, 'calc.html'))).toBe(true)
  })

  it('answers through the Session Remote', async () => {
    const controller = createSessionTestController(ctx, { defaultModelSelection: () => ({ provider: 'p', model: 'm' }), cwd: base })
    await expect(controller.projectPlan({ sessionId: main })).rejects.toMatchObject({ code: 'session/not-found' })
    await expect(controller.turnIntoProject({ sessionId: main, name: '' }))
      .rejects.toMatchObject({ code: 'session/project-name-invalid' })
    await expect(controller.checkProject({ sessionId: main, name: '' }))
      .rejects.toMatchObject({ code: 'session/project-name-invalid' })
  })
})
