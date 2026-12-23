/** What the plugin registers, and how the view's calls reach the Host. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import type { ProposalActions, ProposalOpener } from '../src/client/contract.ts'
import { PROPOSAL_ID, PROPOSAL_KIND } from '../src/client/definition.ts'
import { apply, inject } from '../src/client/index.ts'
import { en, es } from '../src/client/locales.ts'
import { apply as hostApply } from '../src/index.ts'

const booted: { dispose(): Promise<unknown> }[] = []

afterEach(async () => {
  for (const fiber of booted.splice(0)) await fiber.dispose()
})

interface Registered { name: string; key?: string; id?: string; locale: string; inject: () => unknown }

async function boot() {
  const ctx = new Context()
  const registered: Registered[] = []
  const definitions: { id: string; kind: string; title: (address: string) => string }[] = []
  const dictionaries = new Map<string, unknown>()
  const openTab = vi.fn()
  const send = vi.fn((_text: string) => Promise.resolve())
  const remote = {
    apply: vi.fn(), undo: vi.fn(), discard: vi.fn(), capture: vi.fn(), files: vi.fn(),
  }
  for (const [name, call] of Object.entries(remote)) call.mockResolvedValue({ ok: true, value: name })
  ctx.provide('slots', {
    inject: (_name: string, register: () => unknown) => { register() },
    register: (options: Registered) => { registered.push(options) },
  } as never)
  ctx.provide('locale', {
    bind: () => (key: string) => key,
    register: (ns: string, value: unknown) => { dictionaries.set(ns, value); return () => { dictionaries.delete(ns) } },
  } as never)
  ctx.provide('sidebarRight', { openTab } as never)
  ctx.provide('sidebarRightTabs', {
    register: (definition: typeof definitions[number]) => { definitions.push(definition); return () => { definitions.length = 0 } },
  } as never)
  ctx.provide('sessions', { scope: (id: string) => id === 's1' ? { get: () => ({ send }) } : undefined } as never)
  ctx.provide('remote', { changeProposals: remote } as never)
  ctx.provide('remote.changeProposals', remote as never)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  booted.push(fiber)
  const actions = registered.find(({ name }) => name === 'sidebar.right.pane.tab')?.inject() as ProposalActions
  const row = registered.find(({ name }) => name === 'tool.call.toolview')?.inject() as ProposalOpener
  return { registered, definitions, dictionaries, openTab, send, remote, actions, row, fiber }
}

describe('ui-change-proposal', () => {
  it('registers its copy, the tab, and the tool row, and takes them away', async () => {
    expect(hostApply).not.toThrow()
    const m = await boot()
    expect(m.dictionaries.get('changeProposal')).toEqual({ en, es })
    expect(m.definitions.map(({ id, kind, title }) => [id, kind, title('')])).toEqual([[PROPOSAL_ID, PROPOSAL_KIND, 'type.label']])
    expect(m.registered.map(({ name, key, id, locale }) => [name, key ?? id, locale])).toEqual([
      ['sidebar.right.pane.tab', PROPOSAL_ID, 'changeProposal'], ['tool.call.toolview', 'preview_change', 'changeProposal'],
      ['conversation.input.dock', 'change-proposal', 'changeProposal'],
    ])
    m.row.open('p2')
    expect(m.openTab).toHaveBeenCalledWith(PROPOSAL_KIND, { params: { proposal: 'p2' } })
    expect(m.registered.at(-1)?.inject()).toBe(m.row)
    await booted.pop()?.dispose()
    expect(m.definitions).toEqual([])
    expect(m.dictionaries.size).toBe(0)
  })

  it('passes each decision to the Host for the right session and proposal', async () => {
    const { actions, remote } = await boot()
    await actions.apply('s1', 'p1')
    await actions.undo('s1', 'p1')
    await actions.discard('s1', 'p1')
    expect(await actions.capture('s1', 'p1', 'before', 'mobile')).toBe('capture')
    expect(await actions.files('s1', 'p1')).toBe('files')
    for (const call of [remote.apply, remote.undo, remote.discard, remote.files]) expect(call).toHaveBeenCalledExactlyOnceWith('s1', 'p1')
    expect(remote.capture).toHaveBeenCalledExactlyOnceWith('s1', 'p1', 'before', 'mobile')
    remote.apply.mockResolvedValue({ ok: false, error: { code: 'change-proposal/wrong-state', message: 'proposal p1 is applied' } })
    await expect(actions.apply('s1', 'p1')).rejects.toThrow('proposal p1 is applied')
  })

  it('writes to the agent as the user, in the conversation of the proposal', async () => {
    const { actions, send } = await boot()
    await actions.send('s1', 'más grande')
    expect(send).toHaveBeenCalledExactlyOnceWith('más grande')
    await expect(actions.send('gone', 'x')).rejects.toThrow('not open any more')
  })
})
