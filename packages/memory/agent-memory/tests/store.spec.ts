import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import Storage from '@eddym06/traceagent-storage'
import { DomainFacility } from '@eddym06/traceagent-storage-domain'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import {
  AgentMemoryStore,
  MAX_ENTRIES_PER_SCOPE,
  MAX_ENTRY_TEXT_LENGTH,
  MemoryCapacityError,
  MemoryEntryNotFoundError,
  MemoryTextInvalidError,
} from '../src/store.ts'

const contexts: Context[] = []

/** Boot the real storage/domain/store composition over a controllable in-memory medium. */
async function harness(pool = new MemoryMediaPool()) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  await ctx.plugin(AgentMemoryStore)
  return { ctx, pool }
}

afterEach(async () => {
  await Promise.allSettled(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

describe('AgentMemoryStore', () => {
  it('starts empty for any scope', async () => {
    const { ctx } = await harness()
    expect(ctx.agentMemory.list('/workspace/a')).toEqual([])
  })

  it('remembers a new entry and lists it back, scoped', async () => {
    const { ctx } = await harness()
    const entry = await ctx.agentMemory.remember('/workspace/a', '  the user prefers terse replies  ')
    expect(entry.text).toBe('the user prefers terse replies')
    expect(ctx.agentMemory.list('/workspace/a')).toEqual([entry])
    expect(ctx.agentMemory.list('/workspace/b')).toEqual([])
  })

  it('lists most recently updated first', async () => {
    const { ctx } = await harness()
    const first = await ctx.agentMemory.remember('/w', 'first')
    const second = await ctx.agentMemory.remember('/w', 'second')
    // Force distinct updatedAt ordering deterministically instead of racing the clock.
    await ctx.agentMemory.remember('/w', 'first, revised', first.id)
    const [top, bottom] = ctx.agentMemory.list('/w')
    expect(top?.id).toBe(first.id)
    expect(top?.text).toBe('first, revised')
    expect(bottom?.id).toBe(second.id)
  })

  it('overwrites an existing entry in place when id is given', async () => {
    const { ctx } = await harness()
    const created = await ctx.agentMemory.remember('/w', 'draft')
    const updated = await ctx.agentMemory.remember('/w', 'final', created.id)
    expect(updated.id).toBe(created.id)
    expect(updated.createdAt).toBe(created.createdAt)
    expect(ctx.agentMemory.list('/w')).toEqual([updated])
  })

  it('rejects an id from a different scope as not found', async () => {
    const { ctx } = await harness()
    const created = await ctx.agentMemory.remember('/w/a', 'note')
    await expect(ctx.agentMemory.remember('/w/b', 'text', created.id)).rejects.toThrow(MemoryEntryNotFoundError)
  })

  it('rejects an unknown id as not found', async () => {
    const { ctx } = await harness()
    await expect(ctx.agentMemory.remember('/w', 'text', 'does-not-exist')).rejects.toThrow(MemoryEntryNotFoundError)
  })

  it.each([
    ['empty after trimming', '   '],
    ['too long', 'x'.repeat(MAX_ENTRY_TEXT_LENGTH + 1)],
  ])('rejects invalid text: %s', async (_label, text) => {
    const { ctx } = await harness()
    await expect(ctx.agentMemory.remember('/w', text)).rejects.toThrow(MemoryTextInvalidError)
  })

  it('accepts text at the exact length ceiling', async () => {
    const { ctx } = await harness()
    const text = 'x'.repeat(MAX_ENTRY_TEXT_LENGTH)
    const entry = await ctx.agentMemory.remember('/w', text)
    expect(entry.text).toHaveLength(MAX_ENTRY_TEXT_LENGTH)
  })

  it('refuses a new entry once a scope holds the maximum, but still allows overwrites', async () => {
    const { ctx } = await harness()
    const ids: string[] = []
    for (let index = 0; index < MAX_ENTRIES_PER_SCOPE; index += 1) {
      ids.push((await ctx.agentMemory.remember('/w', `entry ${String(index)}`)).id)
    }
    await expect(ctx.agentMemory.remember('/w', 'one more')).rejects.toThrow(MemoryCapacityError)
    // Overwriting an existing entry never counts as "one more".
    await expect(ctx.agentMemory.remember('/w', 'revised', ids[0])).resolves.toBeDefined()
    // A different, uncrowded scope is unaffected by another scope's cap.
    await expect(ctx.agentMemory.remember('/other', 'fits fine')).resolves.toBeDefined()
  })

  it('forgets an existing entry and is idempotent on repeat', async () => {
    const { ctx } = await harness()
    const entry = await ctx.agentMemory.remember('/w', 'note')
    await expect(ctx.agentMemory.forget('/w', entry.id)).resolves.toBe(true)
    expect(ctx.agentMemory.list('/w')).toEqual([])
    await expect(ctx.agentMemory.forget('/w', entry.id)).resolves.toBe(false)
  })

  it('refuses to forget an entry from a different scope', async () => {
    const { ctx } = await harness()
    const entry = await ctx.agentMemory.remember('/w/a', 'note')
    await expect(ctx.agentMemory.forget('/w/b', entry.id)).resolves.toBe(false)
    expect(ctx.agentMemory.list('/w/a')).toEqual([entry])
  })

  it('forgetting an unknown id is a no-op', async () => {
    const { ctx } = await harness()
    await expect(ctx.agentMemory.forget('/w', 'does-not-exist')).resolves.toBe(false)
  })

  it('rejects access before the store has started', async () => {
    const store = new AgentMemoryStore(new Context())
    expect(() => store.list('/w')).toThrow(/not started/)
    await expect(store.remember('/w', 'text')).rejects.toThrow(/not started/)
    await expect(store.forget('/w', 'id')).rejects.toThrow(/not started/)
  })

  it('survives a restart over the same medium', async () => {
    const pool = new MemoryMediaPool()
    const first = await harness(pool)
    const entry = await first.ctx.agentMemory.remember('/w', 'persisted note')
    await first.ctx.fiber.dispose()

    const second = await harness(pool)
    expect(second.ctx.agentMemory.list('/w')).toEqual([entry])
  })
})
