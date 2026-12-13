/**
 * Running a turn again in the same Session: hide, from the model, everything the
 * Session said from that turn on.
 * @module
 */
import { createSystemMessage, type UserMessage } from '@eddym06/traceagent-llm'
import type { Session, SessionSeq } from '@eddym06/traceagent-session'

/**
 * The surface node a prompt asks to run again from.
 * @param message - a prompt about to enter the step.
 * @returns the seq of the first node to drop, or `undefined` for an ordinary prompt.
 */
export function rewindSeqOf(message: UserMessage): number | undefined {
  const { source } = message
  return source.kind === 'user' && 'rewindSeq' in source && typeof source.rewindSeq === 'number'
    ? source.rewindSeq
    : undefined
}

/**
 * Replace one surface node and everything after it with one empty system node,
 * which derives no message. The log keeps the earlier events. The cut is by
 * position, so a replacement written later into an older position stays.
 * @param session - session with an open step.
 * @param fromSeq - first node of the turn that runs again; a node no longer on the surface drops nothing.
 * @param turn - the open turn.
 * @param step - the open step.
 */
export function rewindSurface(session: Session, fromSeq: number, turn: number, step: number): void {
  const nodes = session.surface.nodes
  const first = nodes.findIndex(seq => seq === fromSeq)
  // Node 0 is the system prompt the loop reserves ahead of the first user message.
  if (first < 1) return
  const shadowed = nodes.slice(first)
  session.append('system/message', { turn, step, message: createSystemMessage('', 'agent-loop') }, {
    surfaceOp: { op: 'replace', startSeq: shadowed[0] as SessionSeq, endSeq: shadowed.at(-1) as SessionSeq },
    sourceEventSeqs: [...shadowed],
  })
}
