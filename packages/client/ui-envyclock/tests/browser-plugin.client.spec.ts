/** Wiring of the browser half: the scoped form request, the composer entry, and the Settings section. */
import { Context } from '@eddym06/cordis'
import { describe, expect, it, vi } from 'vitest'
import type { EnvyClockAnswer } from '@eddym06/traceagent-envyclock/types'
import { LocaleRuntime } from '@eddym06/traceagent-client-locale/client'
import { SlotRegistry } from '@eddym06/traceagent-client-ui-renderer/client'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { PendingForm } from '../src/client/contract.ts'
import type { FormRequest } from '../src/client/contract.ts'
import { EnvyClockForm } from '../src/client/EnvyClockForm.tsx'
import { EnvyClockSection } from '../src/client/EnvyClockSection.tsx'
import type { EnvyClockSectionInjected } from '../src/client/EnvyClockSection.tsx'
import { apply, inject } from '../src/client/index.ts'
import { apply as applyHost } from '../src/index.ts'

const SESSION = 's1' as SessionId
const REQUEST: FormRequest = { reason: 'why', items: [], protection: 'key-file', minLength: 6 }
const DECLINED: EnvyClockAnswer = { kind: 'declined' }

type Listener = (
  this: Context, request: FormRequest & { signal?: AbortSignal }, next: () => Promise<EnvyClockAnswer>,
) => Promise<EnvyClockAnswer>

async function bench() {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({
    name: 'root',
    children: { 'conversation.composer': { kind: 'chain', scope: 'session' }, 'settings.section': { kind: 'list', scope: 'global' } },
  } as never, () => null)
  ctx.provide('locale', new LocaleRuntime(ctx))
  const agent = ctx.extend({})
  ctx.provide('sessions', { scopeOf: (owner: Context) => owner === agent ? SESSION : undefined } as never)
  const pending = new Map<PendingForm, () => Promise<void>>()
  ctx.provide('uiSession', {
    registerPendingInteraction: (precedence: () => number) => (form: PendingForm, delegate: () => Promise<void>) => {
      precedence()
      pending.set(form, delegate)
      return () => { pending.delete(form) }
    },
  } as never)
  const listeners = new Map<string, Listener>()
  const manager = { listEntries: vi.fn(), removeEntry: vi.fn() }
  ctx.provide('remote', { $on: (event: string, listener: Listener) => { listeners.set(event, listener) }, envyclockManager: manager } as never)
  ctx.provide('remote.envyclockManager' as never, manager as never)
  await ctx.plugin({ inject: [...inject], apply }).await()
  const ask = (owner: Context, signal?: AbortSignal, next = vi.fn(async () => DECLINED)) => ({
    next, result: listeners.get('envyclock/request')?.call(owner, { ...REQUEST, ...signal === undefined ? {} : { signal } }, next),
  })
  return { ctx, slots, agent, pending, manager, ask }
}

describe('ui-envyclock', () => {
  it('mounts nothing on the host', () => {
    expect(() => { applyHost() }).not.toThrow()
  })

  it('shows a session\'s form in its composer and returns the answer', async () => {
    const b = await bench()
    const { result, next } = b.ask(b.agent)
    const [form] = [...b.pending.keys()] as [PendingForm]
    expect(form).toMatchObject({ kind: 'envyclock', sessionId: SESSION, request: REQUEST })
    const entry = b.slots.entries('conversation.composer')[0]
    expect(entry?.component).toBe(EnvyClockForm)
    const select = entry?.select as unknown as (owner: { pendingInteraction: unknown }) => unknown
    expect(select({ pendingInteraction: form })).toBe(form)
    expect(select({ pendingInteraction: { kind: 'question' } })).toBeNull()
    const answer: EnvyClockAnswer = { kind: 'submitted', commands: 'ask', values: [{ name: 'A', value: 'fake-value' }] }
    form.answer(answer)
    expect(await result).toEqual(answer)
    expect(next).not.toHaveBeenCalled()
    expect(b.pending.size).toBe(0)
  })

  it('leaves a request without a session to the next listener', async () => {
    const b = await bench()
    expect(await b.ask(b.ctx).result).toEqual(DECLINED)
    expect(b.pending.size).toBe(0)
  })

  it('hands an open form to the next listener when it unloads', async () => {
    const b = await bench()
    const { result, next } = b.ask(b.agent)
    await Promise.all([...b.pending.values()].map(delegate => delegate()))
    expect(await result).toEqual(DECLINED)
    expect(next).toHaveBeenCalledOnce()
  })

  it('withdraws the form when the Host cancels it, before or after it opened', async () => {
    const b = await bench()
    const lifetime = new AbortController()
    const { result } = b.ask(b.agent, lifetime.signal)
    lifetime.abort(new Error('the turn ended'))
    await expect(result).rejects.toThrow('the turn ended')
    await expect(b.ask(b.agent, AbortSignal.abort(new Error('too late'))).result).rejects.toThrow('too late')
    expect(b.pending.size).toBe(0)
  })

  it('reads and deletes through the Host for the Settings section', async () => {
    const b = await bench()
    const entry = b.slots.entries('settings.section')[0]
    expect(entry?.component).toBe(EnvyClockSection)
    expect((entry?.options as { label: () => string }).label()).toBe('EnvyClock')
    const face = (entry?.inject as unknown as () => EnvyClockSectionInjected)()
    const listing = { protection: 'key-file', entries: [] }
    b.manager.listEntries.mockResolvedValueOnce({ ok: true, value: listing }).mockResolvedValue({ ok: false, error: { message: 'damaged' } })
    expect(await face.list()).toBe(listing)
    await expect(face.list()).rejects.toThrow('damaged')
    const place = { name: 'A', scope: 'global' } as const
    b.manager.removeEntry.mockResolvedValueOnce({ ok: true, value: { removed: true } }).mockResolvedValue({ ok: false, error: { message: 'locked' } })
    await face.remove(place)
    expect(b.manager.removeEntry).toHaveBeenCalledWith(place)
    await expect(face.remove(place)).rejects.toThrow('locked')
  })
})
