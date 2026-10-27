/**
 * Contract tests for the additive `undo` field on turn boundaries: new fields
 * round-trip, old logs replay unchanged, and unknown data fields do not break
 * replay.
 */

import { describe, expect, it } from 'vitest'
import { Session, SessionEvent, SessionId, SessionSeq } from '@eddym06/traceagent-session'

function startOf(session: Session, index: number) {
  const event = session.snapshotEvents()[index]
  if (event?.type !== 'turn/start') throw new Error('expected a turn/start event')
  return event
}

function endOf(session: Session, index: number) {
  const event = session.snapshotEvents()[index]
  if (event?.type !== 'turn/end') throw new Error('expected a turn/end event')
  return event
}

describe('turn boundary undo field', () => {
  it('round-trips tracking state on turn/start', () => {
    const session = Session.create(SessionId('undo-start'))
    session.append('turn/start', {
      turn: 1,
      undo: { journalTurn: 1, state: 'tracking' },
    })

    expect(session.snapshotEvents()[0]?.data).toEqual({
      turn: 1,
      undo: { journalTurn: 1, state: 'tracking' },
    })
  })

  it('round-trips partial and unavailable states with reasons on turn/end', () => {
    const session = Session.create(SessionId('undo-end'))
    session.append('turn/start', { turn: 1 })
    session.append('turn/end', {
      turn: 1,
      reason: { kind: 'completed' },
      undo: { journalTurn: 1, state: 'partial', reasons: ['unattributed-mutation'] },
    })

    expect(session.snapshotEvents()[1]?.data).toEqual({
      turn: 1,
      reason: { kind: 'completed' },
      undo: { journalTurn: 1, state: 'partial', reasons: ['unattributed-mutation'] },
    })
  })

  it('replays an older log without undo identically', () => {
    const original = Session.create(SessionId('undo-old'))
    original.append('turn/start', { turn: 1 })
    original.append('turn/end', { turn: 1, reason: { kind: 'completed' } })

    const replayed = Session.create(SessionId('undo-old-replay'), original.snapshotEvents())

    expect(replayed.snapshotEvents().slice(0, original.seq)).toEqual(original.snapshotEvents())
    expect(startOf(replayed, 0).data.undo).toBeUndefined()
    expect(endOf(replayed, 1).data.undo).toBeUndefined()
  })

  it('keeps unknown data fields harmless across a JSON round trip', () => {
    const event = {
      type: 'turn/start',
      seq: SessionSeq(0),
      time: 1,
      data: {
        turn: 1,
        undo: { journalTurn: 1, state: 'tracking' },
        futureField: { nested: true },
      },
    } as unknown as SessionEvent

    const session = Session.create(SessionId('undo-future'), [event])
    const stored = JSON.parse(JSON.stringify(session.snapshotEvents()[0])) as { data: Record<string, unknown> }

    expect(stored.data.undo).toEqual({ journalTurn: 1, state: 'tracking' })
    expect(stored.data.futureField).toEqual({ nested: true })
    expect(session.snapshotEvents()[0]?.type).toBe('turn/start')
  })
})
