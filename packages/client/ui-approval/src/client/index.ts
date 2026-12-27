/** Browser approval consumer over the existing scoped Remote Event waterfall. */
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-api-session-controller/client'
import type {} from '@eddym06/traceagent-client-ui-chat/client'
import type { ComposerChainProps } from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type { PendingInteractionPublisher } from '@eddym06/traceagent-client-ui-session/client'
import type { TypertClientEventListener } from '@eddym06/traceagent-typert-protocol'
import type {} from '@eddym06/traceagent-client-locale/client'
import { ApprovalCommand } from './ApprovalCommand.tsx'
import { ApprovalDecisionNotice } from './ApprovalDecisionNotice.tsx'
import { ApprovalPanel } from './ApprovalPanel.tsx'
import { approvalDecisionDefinition } from './approval-decision.ts'
import { ApprovalQueueStore, PendingApproval } from './contract/slots.ts'
import { en, es } from './locales.ts'

export type {
  ApprovalComposerProps,
  ApprovalDecision,
  ApprovalDetailOwnerProps,
  ApprovalPresentationRequest,
  ApprovalRecommendation,
  ApprovalRiskLevel,
} from './contract/slots.ts'
export { ApprovalQueueStore, PendingApproval } from './contract/slots.ts'
export type { ApprovalKey } from './locales.ts'

/** Required services: Agent scopes, Remote Events, Session UI, Conversation, Slot registry, and copy. */
export const inject = ['sessions', 'remote', 'uiSession', 'uiConversation', 'slots', 'locale']

const NS = 'approval'

type ApprovalListener = TypertClientEventListener<'approval/request'>
type ClientApprovalRequest = Parameters<ApprovalListener>[0]
type ClientApprovalNext = Parameters<ApprovalListener>[1]
type ClientApprovalOutcome = Awaited<ReturnType<ApprovalListener>>

/* jscpd:ignore-start -- Approval and Question intentionally mirror one Remote waterfall lifecycle. */
/** Present one request until the user answers or its lifetime ends. */
async function answerApproval(
  ctx: ClientContext,
  owner: ClientContext,
  request: ClientApprovalRequest,
  next: ClientApprovalNext,
  registerPendingInteraction: PendingInteractionPublisher<PendingApproval>,
  queueStore: ApprovalQueueStore,
): Promise<ClientApprovalOutcome> {
  const sessionId = ctx.sessions.scopeOf(owner)
  if (sessionId === undefined) return next()
  const summaryTitle = ctx.sessions.list.getSnapshot().byId[sessionId]?.displayTitle
  const raw = request as ClientApprovalRequest & { readonly summary?: string }
  const recommendation = request.recommendation === 'allow'
    ? 'allow-once'
    : request.recommendation === 'deny'
      ? 'reject'
      : undefined
  const pending: PendingApproval = new PendingApproval(sessionId, {
    toolName: request.toolName,
    ...(request.callId === undefined
      ? {}
      : { callId: request.callId }),
    ...(request.reason === undefined ? {} : { reason: request.reason }),
    ...(request.reasonCode === undefined ? {} : { reasonCode: request.reasonCode }),
    ...(request.detail === undefined ? {} : { detail: request.detail }),
    ...(request.risk === undefined ? {} : { riskLevel: request.risk }),
    ...(request.reversible === undefined ? {} : { reversible: request.reversible }),
    ...(raw.summary === undefined ? {} : { summary: raw.summary }),
    ...(recommendation === undefined ? {} : { recommendation }),
    ...(summaryTitle === undefined || summaryTitle === '' ? {} : { originSessionTitle: summaryTitle }),
    relatedQueue: () => queueStore.forRoot(pending, ctx.sessions.list.getSnapshot().byId),
    subscribeQueue: queueStore.subscribe,
    queueVersion: queueStore.getVersion,
    ...(request.signal === undefined ? {} : { signal: request.signal }),
  })
  const completed = Promise.withResolvers<void>()
  const removeQueue = queueStore.add(pending)
  const remove = registerPendingInteraction(pending, async () => {
    pending.delegate()
    await completed.promise
  })
  try {
    try {
      return await pending.result
    } catch (error) {
      if (pending.isDelegation(error)) return await next()
      throw error
    }
  } finally {
    removeQueue()
    remove()
    completed.resolve()
  }
}
/* jscpd:ignore-end */

/**
 * Install approval copy and the scoped waterfall consumer.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-approval: dictionaries')
  ctx.uiConversation.events.register(approvalDecisionDefinition)
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: 'approval-decision',
    locale: NS,
  }, ApprovalDecisionNotice))
  ctx.slots.inject('conversation.approval.detail', () => ctx.slots.register({
    name: 'conversation.approval.detail',
  }, ApprovalCommand))
  const queueStore = new ApprovalQueueStore()
  const registerPendingInteraction = ctx.uiSession.registerPendingInteraction<PendingApproval>(
    () => 0,
  )
  ctx.slots.inject('conversation.composer', () => ctx.slots.register({
    name: 'conversation.composer',
    priority: 1,
    select: ({ pendingInteraction }: ComposerChainProps): PendingApproval | null =>
      pendingInteraction instanceof PendingApproval ? pendingInteraction : null,
    locale: NS,
    children: {
      'conversation.approval.detail': { kind: 'single', scope: 'session' },
    },
  }, ApprovalPanel))
  ctx.remote.$on('approval/request', function (request, next) {
    return answerApproval(ctx, this, request, next, registerPendingInteraction, queueStore)
  })
}
