/** Inline chat notice for one denied or auto-approved outcome. */
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { ApprovalAutoApprovedBy, ApprovalDecisionChatData, DeniedApprovalOutcome } from './approval-decision.ts'
import type { ApprovalKey } from './locales.ts'
import css from './ApprovalDecisionNotice.module.css'

/** Complete keyed Chat renderer props. */
export type ApprovalDecisionNoticeProps =
  PropsRuntime<'conversation.chat.node', 'approval-decision'>
  & PropsLocale<'approval'>

const OUTCOME_COPY = {
  rejected: { title: 'outcome.rejected.title', detail: 'outcome.rejected.detail' },
  cancelled: { title: 'outcome.cancelled.title', detail: 'outcome.cancelled.detail' },
  unavailable: { title: 'outcome.unavailable.title', detail: 'outcome.unavailable.detail' },
} as const satisfies Record<DeniedApprovalOutcome, { title: ApprovalKey; detail: ApprovalKey }>

const AUTONOMY_COPY = {
  guided: 'autonomy.guided',
  autonomous: 'autonomy.autonomous',
  policy: 'autonomy.policy',
} as const satisfies Record<ApprovalAutoApprovedBy, ApprovalKey>

/**
 * Render the outcome that denied or auto-approved an approval request.
 * @param props - keyed Chat node and localized copy.
 * @returns The inline notice row.
 */
export function ApprovalDecisionNotice({ node, t }: ApprovalDecisionNoticeProps) {
  const data: ApprovalDecisionChatData = node.data
  if (data.outcome === 'allowed-once') {
    const autonomyKey = AUTONOMY_COPY[data.autoApprovedBy ?? 'policy']
    const autonomy = t(autonomyKey)
    return (
      <div className={css.notice} data-outcome={data.outcome} data-auto-approved={data.autoApprovedBy} role="status">
        <span className={css.mark} aria-hidden />
        <span className={css.body}>
          <span className={css.title}>{t('outcome.autoApproved.title', { autonomy })}</span>
          <span className={css.detail}>{t('outcome.autoApproved.detail', { toolName: data.toolName, autonomy })}</span>
        </span>
      </div>
    )
  }
  const copy = OUTCOME_COPY[data.outcome]
  return (
    <div className={css.notice} data-outcome={data.outcome} role="status">
      <span className={css.mark} aria-hidden />
      <span className={css.body}>
        <span className={css.title}>{t(copy.title)}</span>
        <span className={css.detail}>{t(copy.detail, { toolName: data.toolName })}</span>
      </span>
    </div>
  )
}
