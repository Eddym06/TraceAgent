import { describe, expect, it } from 'vitest'
import type { SessionPendingInteraction } from '@eddym06/traceagent-client-ui-session/client'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { shownInteraction } from '../src/client/skeleton/pending-interaction.ts'

const sid = (id: string): SessionId => id as SessionId
const question = (id: string) => ({ key: id, kind: 'approval', sessionId: sid(id) }) as unknown as SessionPendingInteraction
const rows = {
  [sid('root')]: {},
  [sid('child')]: { parentId: sid('root'), origin: 'subagent' as const },
  [sid('leaf')]: { parentId: sid('child'), origin: 'subagent' as const },
  [sid('fork')]: { parentId: sid('root') },
  [sid('a')]: { parentId: sid('b'), origin: 'subagent' as const },
  [sid('b')]: { parentId: sid('a'), origin: 'subagent' as const },
}

describe('the question an open conversation shows', () => {
  it('is its own first, else one from a subagent below it', () => {
    const own = question('root')
    const nested = question('leaf')
    expect(shownInteraction(sid('root'), new Map([[sid('leaf'), nested], [sid('root'), own]]), rows)).toBe(own)
    expect(shownInteraction(sid('root'), new Map([[sid('leaf'), nested]]), rows)).toBe(nested)
    expect(shownInteraction(sid('leaf'), new Map([[sid('leaf'), nested]]), rows)).toBe(nested)
  })

  it('is never one from a fork, a parent, or an unrelated conversation', () => {
    const pending = new Map(['fork', 'a', 'unknown'].map(id => [sid(id), question(id)] as const))
    expect(shownInteraction(sid('root'), pending, rows)).toBeUndefined()
    expect(shownInteraction(sid('child'), new Map([[sid('root'), question('root')]]), rows)).toBeUndefined()
    expect(shownInteraction(undefined, pending, rows)).toBeUndefined()
  })
})
