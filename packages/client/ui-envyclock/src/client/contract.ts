/** One pending EnvyClock form and the props of its composer takeover. */

import type { EnvyClockAnswer, EnvyClockRequestEvent } from '@eddym06/traceagent-envyclock/types'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { SessionId } from '@eddym06/traceagent-session/types'

declare module '@eddym06/traceagent-client-ui-session/client' {
  interface SessionPendingInteractionMap {
    /** Pending form for values the vault should store. */
    envyclock: PendingForm
  }
}

/** What the form shows; the Agent and the cancellation signal stay with the listener. */
export type FormRequest = Pick<EnvyClockRequestEvent, 'reason' | 'items' | 'protection' | 'minLength'>

let nextKey = 0

/**
 * One answerable form. It carries the request to the component and the answer
 * back to the Host; it never keeps the typed values, which live in the
 * component and end with it.
 */
export class PendingForm {
  /** Presentation discriminator used by Session pending-interaction consumers. */
  readonly kind = 'envyclock'
  /** Opaque render identity; every request gets its own. */
  readonly key: string
  /** Settles with the user's answer, or rejects when the form is withdrawn or delegated. */
  readonly result: Promise<EnvyClockAnswer>
  /** Send the user's answer to the Host. A second call does nothing. */
  readonly answer: (answer: EnvyClockAnswer) => void
  /** Withdraw the form with a reason. A settled form ignores it. */
  readonly withdraw: (reason: unknown) => void

  /**
   * @param sessionId - Session whose agent asks.
   * @param request - what the form shows.
   */
  constructor(readonly sessionId: SessionId, readonly request: FormRequest) {
    nextKey += 1
    this.key = `envyclock:${String(nextKey)}`
    const completion = Promise.withResolvers<EnvyClockAnswer>()
    this.result = completion.promise
    this.answer = completion.resolve
    this.withdraw = completion.reject
  }
}

/** Full props of the form: the composer chain's share, the matched form, and copy. */
export type EnvyClockFormProps =
  PropsRuntime<'conversation.composer'>
  & { matched: PendingForm }
  & PropsLocale<'envyclock'>
