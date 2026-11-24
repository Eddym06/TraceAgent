/** One suggested next step: the offer, its choices, and the outcome of a pick. */
import { useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { NextActionChoice } from './next-actions.ts'
import css from './NextActionsCard.module.css'

/** Sending one chosen action as a normal user message. */
export interface NextActionsInjected {
  /**
   * Send one chosen action's prompt into its own session.
   * @param sessionId - session that recorded the offer.
   * @param text - complete instruction the choice carries.
   * @returns completion; failures reject with the transport reason.
   */
  readonly sendAction: (sessionId: SessionId, text: string) => Promise<void>
}

/** Complete keyed Chat renderer props. */
export type NextActionsCardProps =
  PropsRuntime<'conversation.chat.node', 'next-actions'>
  & PropsLocale<'nextActions'>
  & NextActionsInjected

/** What the card reports after a pick, independent of the recorded offer. */
type Outcome =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'sent'; readonly prompt: string }
  | { readonly kind: 'declined' }
  | { readonly kind: 'failed'; readonly reason: string }

/** Failure text for a rejected send. */
function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Render one recorded offer.
 * @param props - the recorded node, session scope, copy, and the send action.
 * @returns the card, or null when the session is gone.
 */
export function NextActionsCard({ node, sessionId, sendAction, useChat, t }: NextActionsCardProps) {
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' })
  const data = node.data
  // The newest loaded Turn owns the live offer once that Turn has closed; while
  // the Turn is still open (for example, awaiting ask_user_question), the card
  // stays non-actionable so it never competes with an active question prompt.
  const newestTurn = useChat(chat => chat.timeline.turnOrder.at(-1) === data.turn)
  const turnOpen = useChat(chat => chat.timeline.turns.get(data.turn)?.status === 'open')
  // An offer is the end of its Turn. When the agent keeps working after it (a verification reminder, a
  // follow-up tool call), the card is no longer last and would sit in the middle of the answer, so it
  // steps aside; the agent offers again once it finishes. A later offer replaces this one. A closing
  // message with no tool call is how a Turn always ends after a tool result, so it does not count.
  const workContinued = useChat(chat => chat.locations.getTurn(data.turn).some((key) => {
    const other = chat.nodes.get(key)
    if (other === undefined || other.anchorSeq <= node.anchorSeq) return false
    if (other.kind === 'next-actions') return true
    if (other.kind === 'turn-tail' || other.kind === 'turn-process' || other.kind === 'context') return false
    if (other.kind === 'assistant-step') {
      const blocks = (other.data as { readonly blocks?: readonly { readonly kind?: string }[] }).blocks
      return blocks?.some(block => block.kind === 'tool-call') === true
    }
    return true
  }))
  const actionable = newestTurn
    && !turnOpen
    && (outcome.kind === 'idle' || outcome.kind === 'sending' || outcome.kind === 'failed')
  const done = !actionable

  const choose = (choice: NextActionChoice): void => {
    if (choice.decline === true) {
      setOutcome({ kind: 'declined' })
      return
    }
    const prompt = choice.prompt
    if (prompt === undefined) return
    setOutcome({ kind: 'sending' })
    void sendAction(sessionId, prompt).then(
      () => { setOutcome({ kind: 'sent', prompt }) },
      (error: unknown) => { setOutcome({ kind: 'failed', reason: reasonOf(error) }) },
    )
  }

  if (workContinued) return null

  return (
    <section className={css.card} data-done={done || undefined} data-outcome={outcome.kind}>
      <div className={css.head}>
        <span className={css.dot} aria-hidden="true" />
        <span className={css.eyebrow}>{t('card.eyebrow')}</span>
      </div>
      <div className={css.body}>
        <p className={css.question}>{data.question}</p>
        {data.detail === undefined ? null : <p className={css.detail}>{data.detail}</p>}
      </div>
      {actionable
        ? (
          <div className={css.actions}>
            {data.actions.map((choice, index) => (
              <button
                key={`${String(index)}:${choice.label}`}
                type="button"
                className={css.action}
                data-kind={choice.decline === true ? 'secondary' : index === 0 ? 'primary' : 'secondary'}
                disabled={outcome.kind === 'sending'}
                onClick={() => { choose(choice) }}
              >
                <span>{choice.label}</span>
                {choice.decline !== true && index === 0 && (
                  <svg className={css.arrow} viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3.5 8h9M8.5 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            ))}
          </div>
        )
        : null}
      <StatusLine outcome={outcome} actionable={actionable} t={t} />
    </section>
  )
}

/** One line under the choices: what happened, or that nothing is offered any more. */
function StatusLine(
  { outcome, actionable, t }: {
    outcome: Outcome
    actionable: boolean
    t: NextActionsCardProps['t']
  },
) {
  if (outcome.kind === 'idle') {
    if (actionable) return null
    return (
      <p className={css.status}>
        <span className={css.statusLabel}>{t('status.finished')}</span>
      </p>
    )
  }
  if (outcome.kind === 'failed') {
    return (
      <p className={css.status} data-tone="error" role="alert">
        <span className={css.statusLabel}>{t('status.failed', { reason: outcome.reason })}</span>
      </p>
    )
  }
  if (outcome.kind === 'sent') {
    return (
      <p className={css.status} aria-live="polite">
        <span className={css.statusLabel}>{t('status.sent')}</span>
        <span className={css.statusText} title={outcome.prompt}>{outcome.prompt}</span>
      </p>
    )
  }
  return (
    <p className={css.status} aria-live="polite">
      <span className={css.statusLabel}>
        {outcome.kind === 'sending' ? t('status.sending') : t('status.declined')}
      </span>
    </p>
  )
}
