import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import Storage from '@eddym06/traceagent-storage'
import { DomainFacility } from '@eddym06/traceagent-storage-domain'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import {
  MAX_TRAIT_LENGTH, profileEnabled, readProfile, renderProfileSection, setProfileEnabled, setProfileTrait,
} from '../src/profile.ts'
import { AgentMemoryStore } from '../src/store.ts'

const contexts: Context[] = []

async function harness(): Promise<AgentMemoryStore> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(new MemoryMediaPool()))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  await ctx.plugin(AgentMemoryStore)
  return ctx.agentMemory
}

afterEach(async () => {
  await Promise.allSettled(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

describe('user profile', () => {
  it('asks for plain language while nothing is known', async () => {
    const text = renderProfileSection(await harness())
    expect(text).toContain('do not assume the person is technical')
    expect(text).toContain('Nothing is known yet')
  })

  it('keeps one value per dimension, in display order', async () => {
    const store = await harness()
    await setProfileTrait(store, 'technical_level', 'writes TypeScript')
    await setProfileTrait(store, 'name', 'Ana')
    await setProfileTrait(store, 'name', '  Ana\n María ')
    expect(readProfile(store).map(trait => [trait.dimension, trait.value])).toEqual([
      ['name', 'Ana María'], ['technical_level', 'writes TypeScript'],
    ])
    expect(renderProfileSection(store)).toContain('- name: Ana María')
  })

  it('removes a dimension with an empty value, also when it was never recorded', async () => {
    const store = await harness()
    await setProfileTrait(store, 'likes', 'short answers')
    await setProfileTrait(store, 'likes', ' ')
    await setProfileTrait(store, 'dislikes', '')
    expect(readProfile(store)).toEqual([])
  })

  it('bounds a value and keeps braces from reading as prompt variables', async () => {
    const store = await harness()
    await setProfileTrait(store, 'context', 'x'.repeat(MAX_TRAIT_LENGTH + 50))
    expect(readProfile(store)[0]?.value).toHaveLength(MAX_TRAIT_LENGTH)
    await setProfileTrait(store, 'context', '{{model}}')
    expect(renderProfileSection(store)).toContain('- context: ((model))')
  })

  it('is left out of the prompt while switched off, keeping what was learned', async () => {
    const store = await harness()
    await setProfileTrait(store, 'role', 'researcher')
    await setProfileEnabled(store, false)
    await setProfileEnabled(store, false)
    expect(profileEnabled(store)).toBe(false)
    expect(renderProfileSection(store)).toBe('')
    await setProfileEnabled(store, true)
    await setProfileEnabled(store, true)
    expect(renderProfileSection(store)).toContain('- role: researcher')
  })
})
