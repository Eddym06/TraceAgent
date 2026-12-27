/** Approval composer and optional correlated-detail contracts. */
import type { ToolCallId } from '@eddym06/traceagent-llm'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {
  PropsLocale, PropsRenderSlots, PropsRuntime,
} from '@eddym06/traceagent-client-ui-slots'
import type { ApprovalKey } from '../locales.ts'

/** Classified operation risk level projected from Host approval policy. */
export type ApprovalRiskLevel = 'low' | 'medium' | 'high'

/** Policy recommendation surfaced in the decision tray. */
export type ApprovalRecommendation = 'allow-once' | 'reject'

/* jscpd:ignore-start -- Approval and Question intentionally own independent pending-settlement lifecycles. */
function settlePendingComposer(settle: () => void, failureMessage: string): Promise<void> {
  try {
    settle()
    return Promise.resolve()
  } catch (error) {
    return Promise.reject(error instanceof Error
      ? error
      : new Error(failureMessage, { cause: error }))
  }
}
/* jscpd:ignore-end */

declare module '@eddym06/traceagent-client-ui-session/client' {
  interface SessionPendingInteractionMap {
    /** Pending approval request. */
    approval: PendingApproval
  }
}

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Approval prompt copy. */
    approval: ApprovalKey
  }

  interface SlotMap {
    /** Optional detail for the Tool call correlated with an approval request. */
    'conversation.approval.detail': {
      kind: 'single'
      scope: 'session'
      owner: ApprovalDetailOwnerProps
    }
  }
}

/** Stable identity handed to an optional approval-detail renderer. */
export interface ApprovalDetailOwnerProps {
  /** Tool call correlated with the request. */
  callId: ToolCallId
}

/** Client-visible fields of an approval request projected through Remote Events. */
export interface ApprovalPresentationRequest {
  /** Tool requesting the decision. */
  readonly toolName: string
  /** Tool call correlated with the request. */
  readonly callId?: ToolCallId
  /** Human-readable reason supplied by the requester. */
  readonly reason?: string
  readonly reasonCode?: string
  /** What the call would run, sent for a subagent whose conversation may not be open. */
  readonly detail?: string
  /** Classified risk level (`low`, `medium`, `high`). */
  readonly riskLevel?: ApprovalRiskLevel
  /** Whether the operation is covered by workspace rollback/checkpointing. */
  readonly reversible?: boolean
  /** One-line action summary for compact tray rows. */
  readonly summary?: string
  /** Policy recommendation for the decision tray. */
  readonly recommendation?: ApprovalRecommendation
  /** Display title of the originating session when escalated from a child subagent. */
  readonly originSessionTitle?: string
  /** Live getter resolving all related pending approvals across this session tree. */
  readonly relatedQueue?: () => readonly PendingApproval[]
  /** Store subscription for live multi-approval queue updates. */
  readonly subscribeQueue?: (listener: () => void) => () => void
  /** Monotonic queue version reader for `useSyncExternalStore`. */
  readonly queueVersion?: () => number
  /** Cancellation projected from the Host waterfall. */
  readonly signal?: AbortSignal
}

/** Decisions this interactive Client presentation can return. */
export type ApprovalDecision = 'allowed-once' | 'rejected'

let nextApprovalKey = 0

/** One answerable Client presentation of a pending Host waterfall. */
export class PendingApproval {
  /** Domain discriminator used by Session pending-interaction consumers. */
  readonly kind: 'approval'
  /** Opaque render identity and one-shot remount axis. */
  readonly key: string
  /** Tool requesting the decision. */
  readonly toolName: string
  /** Correlated Tool call, when supplied by the asker. */
  readonly callId: ToolCallId | undefined
  /** Human-readable reason supplied by the asker. */
  readonly reason: string | undefined
  /** Stable name of a fixed reason, when the asker gave one. */
  readonly reasonCode: string | undefined
  /** What the call would run, when the Host sent it. */
  readonly detail: string | undefined
  /** Classified risk tier when provided by the Host classifier. */
  readonly riskLevel: ApprovalRiskLevel | undefined
  /** Reversibility marker when provided by the Host classifier. */
  readonly reversible: boolean | undefined
  /** Compact action summary when provided by the Host classifier. */
  readonly summary: string | undefined
  /** Policy recommendation when provided by the Host classifier. */
  readonly recommendation: ApprovalRecommendation | undefined
  /** Originating child session title when different from active view context. */
  readonly originSessionTitle: string | undefined
  /** Optional accessor returning all related approvals in the session tree. */
  readonly relatedQueue: (() => readonly PendingApproval[]) | undefined
  /** Optional queue change subscription for multi-item tray updates. */
  readonly subscribeQueue: ((listener: () => void) => () => void) | undefined
  /** Monotonic queue revision reader for tear-free subscription. */
  readonly queueVersion: (() => number) | undefined
  /** Result returned by the Remote Event listener to the Host waterfall. */
  readonly result: Promise<ApprovalDecision>

  readonly #resolve: (outcome: ApprovalDecision) => void
  readonly #reject: (reason: unknown) => void
  readonly #signal: AbortSignal | undefined
  readonly #onAbort: (() => void) | undefined
  readonly #delegated = Symbol('pending approval delegated')
  #settled = false

  /**
   * @param sessionId - Agent/Session identity owning the scoped request.
   * @param request - Host approval request projected through the Remote Event.
   */
  constructor(readonly sessionId: SessionId, request: ApprovalPresentationRequest) {
    this.kind = 'approval'
    nextApprovalKey += 1
    this.key = `approval:${String(nextApprovalKey)}`
    this.toolName = request.toolName
    this.callId = request.callId
    this.reason = request.reason
    this.reasonCode = request.reasonCode
    this.detail = request.detail
    this.riskLevel = request.riskLevel
    this.reversible = request.reversible
    this.summary = request.summary
    this.recommendation = request.recommendation
    this.originSessionTitle = request.originSessionTitle
    this.relatedQueue = request.relatedQueue
    this.subscribeQueue = request.subscribeQueue
    this.queueVersion = request.queueVersion
    const completion = Promise.withResolvers<ApprovalDecision>()
    this.result = completion.promise
    this.#resolve = completion.resolve
    this.#reject = completion.reject
    this.#signal = request.signal
    if (request.signal === undefined) {
      this.#onAbort = undefined
      return
    }
    const onAbort = (): void => {
      this.abort(request.signal?.reason ?? new Error('approval request was aborted'))
    }
    this.#onAbort = onAbort
    request.signal.addEventListener('abort', onAbort, { once: true })
    if (request.signal.aborted) onAbort()
  }

  /**
   * Resolve the Host waterfall with the user's decision.
   * @param outcome - supported interactive decision.
   * @returns promise that resolves once settlement has been accepted.
   */
  answer(outcome: ApprovalDecision): Promise<void> {
    return settlePendingComposer(() => {
      this.finish(() => { this.#resolve(outcome) })
    }, 'pending approval settlement failed')
  }

  /** Delegate an unanswered request to the next waterfall listener. */
  delegate(): void {
    if (this.#settled) return
    this.finish(() => { this.#reject(this.#delegated) })
  }

  /**
   * Test whether a rejection requests waterfall delegation.
   * @param reason - rejection received from {@link PendingApproval.result}.
   * @returns whether {@link PendingApproval.delegate} produced it.
   */
  isDelegation(reason: unknown): boolean {
    return reason === this.#delegated
  }

  /**
   * End an unanswered presentation when its transport, scope, or plugin lifetime ends.
   * @param reason - rejection exposed to the waiting Remote Event listener.
   */
  abort(reason: unknown): void {
    if (this.#settled) return
    this.finish(() => { this.#reject(reason) })
  }

  private finish(settle: () => void): void {
    if (this.#settled) throw new Error(`pending approval ${this.key} is already settled`)
    this.#settled = true
    if (this.#signal !== undefined && this.#onAbort !== undefined) {
      this.#signal.removeEventListener('abort', this.#onAbort)
    }
    settle()
  }
}

/**
 * In-memory store aggregating simultaneous pending approvals across a root
 * session and its child subagents so the composer renders one unified tray.
 */
export class ApprovalQueueStore {
  private items: readonly PendingApproval[] = []
  private version = 0
  private readonly listeners = new Set<() => void>()

  /**
   * Monotonic mutation counter suitable as a `useSyncExternalStore` snapshot.
   * @returns current queue revision number.
   */
  readonly getVersion = (): number => this.version

  /**
   * Read the current list of pending approvals across all active sessions.
   * @returns snapshot array of active approvals in FIFO arrival order.
   */
  readonly getSnapshot = (): readonly PendingApproval[] => this.items

  /**
   * Subscribe to additions or removals in the pending queue.
   * @param listener - callback invoked after queue mutations.
   * @returns unsubscribe function.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Insert a pending approval and receive its cleanup callback.
   * @param pending - newly registered pending approval instance.
   * @returns disposer that removes `pending` when settled or aborted.
   */
  add(pending: PendingApproval): () => void {
    this.items = [...this.items, pending]
    this.version += 1
    for (const listener of this.listeners) listener()
    return () => {
      const next = this.items.filter(entry => entry !== pending)
      if (next.length === this.items.length) return
      this.items = next
      this.version += 1
      for (const listener of this.listeners) listener()
    }
  }

  /**
   * Return `primary` first followed by any simultaneous pending approvals owned
   * by the same session or its descendant subagent sessions.
   * @param primary - the pending approval elected on the active session.
   * @param byId - session directory map containing `parentId` links.
   * @returns ordered pending approvals for the decision tray.
   */
  forRoot(
    primary: PendingApproval,
    byId?: Readonly<Record<string, { readonly parentId?: SessionId }>>,
  ): readonly PendingApproval[] {
    const related = new Set<SessionId>([primary.sessionId])
    if (byId !== undefined) {
      let added = true
      while (added) {
        added = false
        for (const [id, summary] of Object.entries(byId)) {
          if (summary.parentId !== undefined && related.has(summary.parentId) && !related.has(id as SessionId)) {
            related.add(id as SessionId)
            added = true
          }
        }
      }
    }
    const extra = this.items.filter(item => item !== primary && related.has(item.sessionId))
    return [primary, ...extra]
  }
}

/** Full props of the approval composer takeover. */
export type ApprovalComposerProps =
  PropsRuntime<'conversation.composer'>
  & PropsRenderSlots<'conversation.approval.detail'>
  & { matched: PendingApproval; queue?: readonly PendingApproval[] }
  & PropsLocale<'approval'>
