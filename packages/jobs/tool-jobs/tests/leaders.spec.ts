import { describe, expect, it } from 'vitest'
import type { Context } from '@eddym06/cordis'
import { leadersOf } from '../src/index.ts'

describe('leadersOf', () => {
  it('returns the owner chain above an agent, nearest first, never peers', () => {
    const lead = { id: 'lead' }
    const child = { id: 'child' }
    const grandchild = { id: 'grandchild' }
    const peer = { id: 'peer' }
    const owners = new Map<unknown, unknown>([[child, lead], [grandchild, child]])
    const all = [lead, child, grandchild, peer]
    const ctx = {
      agents: {
        list: () => all,
        isOwnedBy: (id: string, owner: unknown) => owners.get(all.find(a => a.id === id)) === owner,
      },
    } as unknown as Context
    expect(leadersOf(ctx, grandchild as never)).toEqual([child, lead])
    expect(leadersOf(ctx, lead as never)).toEqual([])
    expect(leadersOf(ctx, peer as never)).toEqual([])
  })
})
