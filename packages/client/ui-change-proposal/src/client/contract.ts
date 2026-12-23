/** What the proposal view asks of its plugin, and the shared reading of a proposal. */
import type { ProposalCapture, ProposalFileDiff, ProposalInfo, ProposalSide, ProposalViewName } from '@eddym06/traceagent-change-proposals/types'
import type { ChangeProposalKey } from './locales.ts'

/** Calls the view makes; each rejects with a reason the view shows. */
export interface ProposalActions {
  readonly apply: (sessionId: string, id: string) => Promise<void>
  readonly undo: (sessionId: string, id: string) => Promise<void>
  readonly discard: (sessionId: string, id: string) => Promise<void>
  readonly capture: (sessionId: string, id: string, side: ProposalSide, view: ProposalViewName) => Promise<ProposalCapture>
  readonly files: (sessionId: string, id: string) => Promise<readonly ProposalFileDiff[]>
  /** Send a message to the agent as the user. */
  readonly send: (sessionId: string, text: string) => Promise<void>
}

/** What the row in the conversation and the line above the composer ask of their plugin. */
export interface ProposalOpener {
  /** Open the comparison of one proposal. */
  readonly open: (id: string) => void
}

/**
 * Name where a proposal stands.
 * @param proposal - the proposal.
 * @returns the locale key of its state, or of the step an unfinished one is at.
 */
export function stateKey(proposal: ProposalInfo): ChangeProposalKey {
  const { state, stage } = proposal
  return state === 'preparing' || state === 'building' ? `state.${stage ?? 'copying'}` : `state.${state}`
}
