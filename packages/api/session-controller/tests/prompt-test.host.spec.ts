import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionEvent, SessionId } from '@eddym06/traceagent-session'
import type { SessionRequestId } from '../src/types.ts'
import { SessionPromptTurnWaiter } from '../src/prompt-test.ts'

const sessionId = 'session-1' as SessionId
const requestId = 'request-1' as SessionRequestId

function event(type: string, data: unknown): SessionEvent {
  return { type, seq: 1, time: 1_000, data } as SessionEvent
}

afterEach(() => vi.useRealTimers())

describe('SessionPromptTurnWaiter', () => {
  it('returns only the response and checkpoint for the turn containing its request id', async () => {
    const waiter = new SessionPromptTurnWaiter(sessionId, requestId, 500)
    waiter.observe('another-session' as SessionId, event('turn/start', { turn: 1, rewindable: true }))
    waiter.observe(sessionId, event('system/message', {}))
    waiter.observe(sessionId, event('turn/start', {
      turn: 4, rewindable: true, checkpointManifestId: 'manifest-1',
    }))
    waiter.observe(sessionId, event('user/message', { source: { kind: 'user', rpcId: 'other' } }))
    waiter.observe(sessionId, event('assistant/message', { turn: 4, message: { content: [{ type: 'text', text: 'unmatched' }] } }))
    waiter.observe(sessionId, event('user/message', { source: { kind: 'user', rpcId: requestId } }))
    waiter.observe(sessionId, event('assistant/message', { turn: 3, message: { content: [{ type: 'text', text: 'wrong turn' }] } }))
    waiter.observe(sessionId, event('assistant/message', { turn: 4, message: { content: [
      { type: 'text', text: 'answer' }, { type: 'image', data: 'ignored' }, { type: 'text', text: '' },
    ] } }))
    waiter.observe(sessionId, event('turn/end', { turn: 3 }))
    waiter.observe(sessionId, event('turn/end', { turn: 4 }))
    expect(await waiter.result).toEqual({
      turn: 4, response: 'answer', rewindable: true, manifestId: 'manifest-1',
    })
    waiter.dispose()
    waiter.observe(sessionId, event('turn/end', { turn: 4 }))
  })

  it('returns non-rewindable state when a turn has no manifest', async () => {
    const waiter = new SessionPromptTurnWaiter(sessionId, requestId, 500)
    waiter.observe(sessionId, event('turn/start', { turn: 2, rewindable: false }))
    waiter.observe(sessionId, event('user/message', { source: { kind: 'user', rpcId: requestId } }))
    waiter.observe(sessionId, event('turn/end', { turn: 2 }))
    expect(await waiter.result).toEqual({ turn: 2, response: '', rewindable: false })
  })

  it('times out and releases an explicitly disposed waiter', async () => {
    vi.useFakeTimers()
    const timed = new SessionPromptTurnWaiter(sessionId, requestId, 100)
    const timedResult = expect(timed.result).rejects.toMatchObject({ code: 'session/prompt-timeout' })
    await vi.advanceTimersByTimeAsync(100)
    await timedResult

    const disposed = new SessionPromptTurnWaiter(sessionId, requestId, 100)
    const disposedResult = expect(disposed.result).rejects.toThrow('disposed')
    disposed.dispose()
    await disposedResult
  })

  it('waits when the matching message has no active turn', async () => {
    vi.useFakeTimers()
    const waiter = new SessionPromptTurnWaiter(sessionId, requestId, 50)
    waiter.observe(sessionId, event('user/message', { source: { kind: 'user', rpcId: requestId } }))
    waiter.observe(sessionId, event('turn/end', { turn: 1 }))
    const result = expect(waiter.result).rejects.toMatchObject({ code: 'session/prompt-timeout' })
    await vi.advanceTimersByTimeAsync(50)
    await result
  })
})
