/**
 * Running a turn again in the same Session: hide, from the model, everything the
 * Session said from that turn on.
 * @module
 */
import { createSystemMessage, type UserMessage } from '@eddym06/traceagent-llm'
import type { Session, SessionSeq } from '@eddym06/traceagent-session'

/**
 * The turn a queued prompt asks to run again.
 * @param message - the next queued prompt, if any.
 * @returns the turn number, or `undefined` for an ordinary prompt.
 */
export function rewindTurnOf(message: UserMessage | undefined): number | undefined {
  const source = message?.source
  return source !== undefined && source.kind === 'user' && 'rewindTurn' in source && typeof source.rewindTurn === 'number'
    ? source.rewindTurn
    : undefined
}

/**
 * Replace every surface node from a turn on with one empty system node, which
 * derives no message. The log keeps the earlier events. The system prompt at the
 * head of the surface stays.
 * @param session - session with an open turn.
 * @param fromTurn - earlier turn whose messages, and every later one, leave the model's history.
 * @param turn - the open turn that runs again.
 */
export function rewindSurface(session: Session, fromTurn: number, turn: number): void {
  const events = session.snapshotEvents()
  const start = events.findLast(event => event.type === 'turn/start' && event.data.turn === fromTurn)
  if (start === undefined) return
  const nodes = session.surface.nodes
  const first = nodes.findIndex((seq, index) => seq > start.seq && !(index === 0 && events[seq]?.type === 'system/message'))
  if (first === -1) return
  const shadowed = nodes.slice(first)
  session.append('system/message', { turn, step: 1, message: createSystemMessage('', 'agent-loop') }, {
    surfaceOp: { op: 'replace', startSeq: shadowed[0] as SessionSeq, endSeq: shadowed.at(-1) as SessionSeq },
    sourceEventSeqs: [...shadowed],
  })
}
