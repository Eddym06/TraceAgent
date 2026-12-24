import { describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import type { EnvyLockEntryInfo } from '@eddym06/traceagent-envylock'
import { remoteMethods } from '@eddym06/traceagent-typert-protocol'
import EnvyLockManagerGateway from '../src/index.ts'

const ENTRY: EnvyLockEntryInfo = {
  name: 'API_KEY', scope: 'workspace', workspace: '/work', label: 'Key', purpose: 'Test.', hosts: [], commands: 'ask',
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}

describe('EnvyLockManagerGateway', () => {
  it('lists and deletes, and offers no method that reads or writes a value', async () => {
    const ctx = new Context()
    const remove = vi.fn(async () => true)
    ctx.provide('envylock', { protection: 'key-file', listAll: async () => [ENTRY], remove } as never)
    await ctx.plugin(EnvyLockManagerGateway)
    const gateway = ctx.get('envylockManager') as EnvyLockManagerGateway
    expect(remoteMethods(gateway).map(entry => entry.method).sort()).toEqual(['listEntries', 'removeEntry'])
    expect(await gateway.listEntries()).toEqual({ protection: 'key-file', entries: [ENTRY] })
    const place = { name: 'API_KEY', scope: 'workspace', workspace: '/work' } as const
    expect(await gateway.removeEntry(place)).toEqual({ removed: true })
    expect(remove).toHaveBeenCalledWith(place)
  })
})
