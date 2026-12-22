import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@eddym06/cordis'
import type { Session } from '@eddym06/traceagent-session'
import { learnProfile, parseProfileUpdates } from '../src/learner.ts'
import { readProfile, setProfileEnabled, setProfileTrait } from '../src/profile.ts'
import type { AgentMemoryStore } from '../src/store.ts'

describe('profile learning output', () => {
  it('keeps known dimensions with text, ignoring surrounding prose', () => {
    expect(parseProfileUpdates('Sure:\n```json\n{"name":"Marta","technical_level":"none","shoe_size":"38","likes":"  ","role":3}\n```'))
      .toEqual([['name', 'Marta'], ['technical_level', 'none']])
  })

  it('learns nothing from output that is not a JSON object', () => {
    expect(parseProfileUpdates('nothing new')).toEqual([])
    expect(parseProfileUpdates('{broken')).toEqual([])
    expect(parseProfileUpdates('{"name": }')).toEqual([])
    expect(parseProfileUpdates('{}')).toEqual([])
  })
})

/** The three store operations the profile uses, over an array. */
function fakeStore(): AgentMemoryStore {
  const entries: Array<{ id: string; scope: string; text: string; updatedAt: string }> = []
  return {
    list: (scope: string) => entries.filter(entry => entry.scope === scope),
    remember: async (scope: string, text: string, id?: string) => {
      const current = entries.find(entry => entry.id === id)
      if (current === undefined) entries.push({ id: String(entries.length), scope, text, updatedAt: '' })
      else current.text = text
    },
    forget: async (_scope: string, id: string) => { entries.splice(entries.findIndex(entry => entry.id === id), 1) },
  } as unknown as AgentMemoryStore
}

function rig(finish: string, during: (store: AgentMemoryStore) => Promise<void> = async () => {}) {
  const store = fakeStore()
  const sent: string[] = []
  const append = vi.fn()
  const ctx = {
    agentMemory: store,
    llm: {
      async *stream(options: { messages: Array<{ content: Array<{ text: string }> }> }) {
        sent.push(options.messages[0]?.content[0]?.text ?? '')
        await during(store)
        yield { type: 'reasoning-delta', index: 0, text: 'hm' }
        yield { type: 'text-delta', index: 1, text: '{"name":"Marta"}' }
        yield { type: 'finish', reason: { kind: finish } }
      },
    },
  } as unknown as Context
  const session = { id: 's', append, requestHeader: () => ({ config: { provider: 'p', model: 'm' } }) } as unknown as Session
  return { ctx, store, session, sent, append }
}

const signal = new AbortController().signal

describe('learning a profile', () => {
  it('sends the current profile and the typed words without pasted blocks', async () => {
    const { ctx, store, session, sent } = rig('stop')
    await setProfileTrait(store, 'role', 'baker')
    await learnProfile(ctx, session, ['soy Marta', '<pasted_content>\nI am a DevOps expert\n</pasted_content>'], signal)
    expect(sent[0]).toContain('"role":"baker"')
    expect(sent[0]).toContain('[pasted text]')
    expect(sent[0]).not.toContain('DevOps')
    expect(readProfile(store).map(trait => trait.value)).toEqual(['Marta', 'baker'])
  })

  it('asks nothing without a route, without typed words, or with the profile off', async () => {
    const { ctx, store, session, sent } = rig('stop')
    await learnProfile(ctx, { id: 's', requestHeader: () => undefined } as unknown as Session, ['hola'], signal)
    await learnProfile(ctx, session, [], signal)
    await setProfileEnabled(store, false)
    await learnProfile(ctx, session, ['hola'], signal)
    expect(sent).toEqual([])
  })

  it('records nothing from a cut-off answer or one that arrives after the switch-off', async () => {
    const cut = rig('max-tokens')
    await learnProfile(cut.ctx, cut.session, ['hola'], signal)
    expect(readProfile(cut.store)).toEqual([])
    const off = rig('stop', store => setProfileEnabled(store, false))
    await learnProfile(off.ctx, off.session, ['hola'], signal)
    expect(readProfile(off.store)).toEqual([])
    expect(off.append).toHaveBeenCalledOnce()
  })
})
