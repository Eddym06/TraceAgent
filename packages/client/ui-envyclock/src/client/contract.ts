/** The EnvyClock forms waiting for the user and the props of the card above the composer. */

import type { EnvyClockAnswer, EnvyClockCommandUse, EnvyClockRequestEvent } from '@eddym06/traceagent-envyclock/types'
import { notifySubscribers } from '@eddym06/traceagent-client-store'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { SessionId } from '@eddym06/traceagent-session/types'

declare module '@eddym06/traceagent-client-ui-session/client' {
  interface SessionPendingInteractionMap {
    /** Pending form for values the vault should store. */
    envyclock: PendingForm
  }
}

/** What the form shows; the Agent and the cancellation signal stay with the listener. */
export type FormRequest = Pick<EnvyClockRequestEvent, 'reason' | 'items' | 'protection' | 'minLength'>

/** What the user has done to one form so far. */
export interface FormDraft {
  /** Typed values by name. */
  readonly values: Readonly<Record<string, string>>
  /** The choice about commands. */
  readonly commands: EnvyClockCommandUse
  /** Whether only the title shows. */
  readonly collapsed: boolean
}

let nextKey = 0

/**
 * One answerable form. It carries the request to the card and the answer back
 * to the Host. It also holds the draft, so that visiting another session does
 * not lose half-typed values: only in memory, and only until the form ends.
 */
export class PendingForm {
  /** Presentation discriminator used by Session pending-interaction consumers. */
  readonly kind = 'envyclock'
  /** Opaque render identity; every request gets its own. */
  readonly key: string
  /** Settles with the user's answer, or rejects when the form is withdrawn or delegated. */
  readonly result: Promise<EnvyClockAnswer>
  readonly #settle: PromiseWithResolvers<EnvyClockAnswer>
  #draft: FormDraft

  /**
   * @param sessionId - Session whose agent asks.
   * @param request - what the form shows.
   */
  constructor(readonly sessionId: SessionId, readonly request: FormRequest) {
    nextKey += 1
    this.key = `envyclock:${String(nextKey)}`
    this.#settle = Promise.withResolvers<EnvyClockAnswer>()
    this.result = this.#settle.promise
    this.#draft = {
      values: {},
      commands: request.items.every(item => item.commands === 'allow') ? 'allow' : 'ask',
      collapsed: false,
    }
  }

  /** The draft a card opened for this form starts from. */
  get draft(): FormDraft {
    return this.#draft
  }

  /**
   * Keep the draft for the next card that shows this form.
   * @param draft - current state of the card.
   */
  keep(draft: FormDraft): void {
    this.#draft = draft
  }

  /**
   * Send the user's answer to the Host. A second call does nothing.
   * @param answer - the values, or the refusal.
   */
  answer(answer: EnvyClockAnswer): void {
    this.#forget()
    this.#settle.resolve(answer)
  }

  /**
   * Withdraw the form. A settled form ignores it.
   * @param reason - what {@link result} rejects with.
   */
  withdraw(reason: unknown): void {
    this.#forget()
    this.#settle.reject(reason)
  }

  #forget(): void {
    this.#draft = { ...this.#draft, values: {} }
  }
}

/** The open forms of every Session, oldest first. */
export class OpenForms {
  private forms: readonly PendingForm[] = []
  private readonly listeners = new Set<() => void>()

  /**
   * Add a form until the returned function removes it.
   * @param form - a form the user can answer.
   * @returns removes it.
   */
  add(form: PendingForm): () => void {
    this.publish([...this.forms, form])
    return () => { this.publish(this.forms.filter(candidate => candidate !== form)) }
  }

  /**
   * Follow the form one Session shows.
   * @param sessionId - the Session.
   * @returns its oldest open form, or undefined.
   */
  of(sessionId: SessionId): HostObservable<PendingForm | undefined> {
    return {
      getSnapshot: () => this.forms.find(form => form.sessionId === sessionId),
      subscribe: (listener) => {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }
  }

  private publish(forms: readonly PendingForm[]): void {
    this.forms = forms
    notifySubscribers(this.listeners, '[ui-envyclock] open forms')
  }
}

/** What the plugin gives the card: the form of its Session. */
export interface EnvyClockFormInjected {
  readonly hooks: { readonly openForm: HostObservable<PendingForm | undefined> }
}

/** Full props of the card above the composer. */
export type EnvyClockFormProps =
  PropsRuntime<'conversation.input.dock'>
  & InjectFace<EnvyClockFormInjected>
  & PropsLocale<'envyclock'>
