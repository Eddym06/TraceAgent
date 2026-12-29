/** When an agent may give its conversation a folder of its own, and what happens once its turn ends. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import type { UserMessage } from '@eddym06/traceagent-llm'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { registerProjectTool } from '../src/project.ts'

const QUICK = '/ta/quick-start'
let ctx: Context
let free: boolean
let asked: { reason: string; reasonCode?: string }[]
let idle: PromiseWithResolvers<undefined>
const controller = { checkProject: vi.fn(), turnIntoProject: vi.fn(), resolveAgent: vi.fn() }
const archiveSession = vi.fn()
const steer = vi.fn<(message: UserMessage) => void>()
const childSteer = vi.fn<(message: UserMessage) => void>()

beforeEach(async () => {
  vi.resetAllMocks()
  free = false
  asked = []
  idle = Promise.withResolvers()
  controller.checkProject.mockResolvedValue({ path: '/ta/Calculadora' })
  controller.turnIntoProject.mockResolvedValue({ sessionId: 'child', path: '/ta/Calculadora', left: [] })
  controller.resolveAgent.mockResolvedValue({ agent: { steer: childSteer } })
  archiveSession.mockResolvedValue(undefined)
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionStore)
  ctx.provide('approval', { request: async (request: { reason: string; reasonCode?: string }) => { asked.push(request); return 'allowed-once' } } as never)
  ctx.provide('sessionController', controller as never)
  ctx.provide('workspaceController', { quickStartPath: QUICK } as never)
  ctx.provide('workspaceRegistry', { archiveSession } as never)
})
afterEach(async () => { await ctx.fiber.dispose() })

const mount = async () => await ctx.plugin({ name: 'project-tool', inject: ['tools'], apply: (inner: Context) => { registerProjectTool(inner, () => free) } })

function caller(cwd = QUICK) {
  const session = ctx.sessions.create(SessionId('me'), { meta: { cwd } })
  const end = (kind: 'completed' | 'aborted'): void => {
    session.append('turn/start', { turn: 1 })
    session.append('turn/end', { turn: 1, reason: { kind } as never })
  }
  return { agent: { id: session.id, session, whenIdle: () => idle.promise, steer }, end }
}

async function run(agent: object | undefined, args: object = { name: ' Calculadora ' }) {
  const result = await ctx.tools.execute({
    callId: ToolCallId('c1'), name: 'turn_into_project', arguments: args, signal: new AbortController().signal,
    ...agent === undefined ? {} : { agent },
  } as never)
  return { isError: result.isError, text: result.content.map(block => block.type === 'text' ? block.text : '').join('') }
}
const textOf = (message: UserMessage | undefined): string => message?.content.map(block => block.type === 'text' ? block.text : '').join('') ?? ''

describe('turn_into_project', () => {
  it('asks the user, waits for the turn to end, moves, archives the source, and goes on there', async () => {
    await mount()
    const { agent, end } = caller()
    const result = await run(agent, { name: ' Calculadora ', next: ' instala las dependencias ' })
    expect(asked).toMatchObject([{ reasonCode: 'sessions.project', reason: 'Turn this conversation into a project: Calculadora' }])
    expect(result.text).toContain('continues in /ta/Calculadora')
    expect((await run(agent)).text).toContain('already waiting')
    expect(controller.turnIntoProject).not.toHaveBeenCalled()
    end('completed')
    idle.resolve(undefined)
    await vi.waitFor(() => { expect(childSteer).toHaveBeenCalledOnce() })
    expect(controller.turnIntoProject).toHaveBeenCalledWith({ sessionId: 'me', name: 'Calculadora' })
    expect(archiveSession).toHaveBeenCalledWith('me')
    expect(controller.resolveAgent).toHaveBeenCalledWith('child')
    expect(textOf(childSteer.mock.calls[0]?.[0])).toContain('instala las dependencias')
    expect(steer).not.toHaveBeenCalled()
  })

  it('tells only the main agent of a quick-start session when to make a project', async () => {
    await mount()
    const told = async (header?: object): Promise<boolean> => {
      const { sections } = await ctx.systemPrompt.assemble(header === undefined ? {} : { agent: { session: { header } } } as never)
      return sections.some(section => section.name === 'session:quick-start' && section.text.includes('turn_into_project'))
    }
    expect(await told({ cwd: QUICK })).toBe(true)
    expect(await told({ cwd: QUICK, origin: 'subagent' })).toBe(false)
    expect(await told({ cwd: '/ta/Calculadora' })).toBe(false)
    expect(await told({})).toBe(false)
    expect(await told()).toBe(false)
  })

  it('does not ask with full access, and starts no work nobody asked for', async () => {
    free = true
    await mount()
    const { agent, end } = caller()
    await run(agent)
    end('completed')
    idle.resolve(undefined)
    await vi.waitFor(() => { expect(archiveSession).toHaveBeenCalledOnce() })
    expect(asked).toEqual([])
    expect(controller.resolveAgent).not.toHaveBeenCalled()
  })

  it('moves nothing when the user stops the turn, or when no turn ended', async () => {
    await mount()
    const { agent, end } = caller()
    await run(agent)
    idle.resolve(undefined)
    await idle.promise
    await vi.waitFor(async () => { expect((await run(agent)).text).toContain('When your turn ends') })
    end('aborted')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(controller.turnIntoProject).not.toHaveBeenCalled()
  })

  it('moves nothing after the tool is unloaded', async () => {
    const fiber = await mount()
    const { agent, end } = caller()
    await run(agent)
    await fiber.dispose()
    end('completed')
    idle.resolve(undefined)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(controller.turnIntoProject).not.toHaveBeenCalled()
  })

  it('refuses other folders, a missing agent, and what the controller refuses', async () => {
    await mount()
    expect((await run(undefined)).text).toContain('requires a calling agent')
    const { agent } = caller('/w/own')
    expect(await run(agent)).toMatchObject({ isError: true, text: expect.stringContaining('already has a folder of its own') as string })
    ctx.sessions.get(SessionId('me'))
    const quick = { ...agent, session: { header: { cwd: QUICK } } }
    controller.checkProject.mockRejectedValue(new Error('"/ta/Calculadora" already exists'))
    expect(await run(quick)).toMatchObject({ isError: true, text: expect.stringContaining('already exists') as string })
  })

  it('exists for nobody to use when the host offers no quick start', async () => {
    ctx.set('workspaceController', {} as never)
    await mount()
    expect((await run(caller().agent)).isError).toBe(true)
  })

  it('tells the agent when the move fails, and logs what fails after it', async () => {
    free = true
    await mount()
    const { agent, end } = caller()
    controller.turnIntoProject.mockRejectedValueOnce(new Error('disk full'))
    await run(agent)
    end('completed')
    idle.resolve(undefined)
    await vi.waitFor(() => { expect(steer).toHaveBeenCalledOnce() })
    expect(textOf(steer.mock.calls[0]?.[0])).toContain('disk full')
    expect(archiveSession).not.toHaveBeenCalled()
    controller.resolveAgent.mockResolvedValue({ error: new Error('gone') })
    idle = Promise.withResolvers()
    await run(agent, { name: 'Calculadora', next: 'sigue' })
    end('completed')
    idle.resolve(undefined)
    await vi.waitFor(() => { expect(controller.resolveAgent).toHaveBeenCalledOnce() })
    expect(childSteer).not.toHaveBeenCalled()
  })

  it('names the project for the person who watches', async () => {
    await mount()
    expect(ctx.tools.get('turn_into_project')?.presentCall?.({ name: 'Calculadora' })?.title).toBe('Turn into a project: Calculadora')
  })
})
