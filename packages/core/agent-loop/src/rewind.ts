/**
 * Running a turn again in the same Session: hide, from the model, everything the
 * Session said from that turn on.
 * @module
 */
import { createSystemMessage, type UserMessage } from '@eddym06/traceagent-llm'
import type { Session, SessionSeq } from '@eddym06/traceagent-session'

/**
 * Where a queued prompt asks to run again from.
 * @param message - the next queued prompt, if any.
 * @returns the log position of that turn's start, or `undefined` for an ordinary prompt.
 */
export function rewindSeqOf(message: UserMessage | undefined): number | undefined {
  const source = message?.source
  return source !== undefined && source.kind === 'user' && 'rewindSeq' in source && typeof source.rewindSeq === 'number'
    ? source.rewindSeq
    : undefined
}

/**
 * Replace every surface node after a log position with one empty system node,
 * which derives no message. The log keeps the earlier events. The system prompt
 * at the head of the surface stays.
 * @param session - session with an open turn.
 * @param fromSeq - start of the earlier turn whose messages, and every later one, leave the model's history.
 * @param turn - the open turn that runs again.
 */
export function rewindSurface(session: Session, fromSeq: number, turn: number): void {
  const nodes = session.surface.nodes
  // Node 0 is the system prompt the loop reserves ahead of the first user message.
  const first = nodes.findIndex((seq, index) => index > 0 && seq > fromSeq)
  if (first === -1) return
  const shadowed = nodes.slice(first)
  session.append('system/message', { turn, step: 1, message: createSystemMessage('', 'agent-loop') }, {
    surfaceOp: { op: 'replace', startSeq: shadowed[0] as SessionSeq, endSeq: shadowed.at(-1) as SessionSeq },
    sourceEventSeqs: [...shadowed],
  })
}
