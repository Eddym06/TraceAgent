/** Composer takeover and multi-request decision tray for pending approvals. */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Button } from '@eddym06/traceagent-client-ui-primitives'
import type { ApprovalComposerProps, ApprovalDecision, ApprovalRiskLevel, PendingApproval } from './contract/slots.ts'
import type { ApprovalKey } from './locales.ts'
import css from './ApprovalPanel.module.css'

const NOOP_SUBSCRIBE = () => () => {}
const ZERO_VERSION = () => 0

/** Dictionary key of each reason code the Host's confirmation rules send. */
const REASON_COPY: Readonly<Record<string, ApprovalKey>> = {
  'confirm.gitPush': 'reason.gitPush',
  'confirm.deleteFiles': 'reason.deleteFiles',
  'confirm.shell': 'reason.shell',
  'manual.firstUse': 'reason.manualTool',
  'manual.newSite': 'reason.manualSite',
  'manual.firstUseAndSite': 'reason.manualBoth',
  'envylock.command': 'reason.envylockCommand',
  'envylock.host': 'reason.envylockHost',
  'envylock.forget': 'reason.envylockForget',
  'envylock.test': 'reason.envylockTest',
  'envylock.file': 'reason.envylockFile',
  'sessions.otherProject': 'reason.sessionsOtherProject',
  'sessions.message': 'reason.sessionsMessage',
  'sessions.project': 'reason.sessionsProject',
  'proposal.realData': 'reason.proposalRealData',
}

/** The tool and site a Manual mode reason names, for its translated sentence. */
function manualNames(toolName: string, reason: string | undefined): { tool: string; site: string } {
  return { tool: toolName, site: /first visit to (\S+)/.exec(reason ?? '')?.[1] ?? '' }
}

/** The stored values and the host or file an EnvyLock reason names, for its translated sentence. */
function envylockNames(reason: string | undefined): { names: string; host: string } {
  const match = /^EnvyLock: (?:use|send|delete|test|write) (.+?)(?: in a command| (?:to|with) (.+))?$/.exec(reason ?? '')
  return { names: match?.[1] ?? '', host: match?.[2] ?? '' }
}

/** The project a question about reading other sessions names, for its translated sentence. */
function projectName(reason: string | undefined): { project: string } {
  return { project: /^Read the conversations of another project: (.+)$/.exec(reason ?? '')?.[1] ?? '' }
}

/** The session or new project a question names, for its translated sentence. */
function sessionTitle(reason: string | undefined): { title: string } {
  return { title: /^(?:Send a message to the agent of another session|Turn this conversation into a project): (.+)$/.exec(reason ?? '')?.[1] ?? '' }
}

/** Whether an allowed request also covers later ones of its kind in this conversation, as Manual mode does. */
function isFirstUse(item: PendingApproval): boolean {
  return item.reasonCode?.startsWith('manual.') === true
}

const RISK_COPY: Record<ApprovalRiskLevel, ApprovalKey> = {
  low: 'risk.low',
  medium: 'risk.medium',
  high: 'risk.high',
}

function isRecommendedAllow(item: PendingApproval): boolean {
  return (item.recommendation ?? (item.riskLevel === 'high' ? 'reject' : 'allow-once')) === 'allow-once'
}

function nonEmptyQueue(
  primary: PendingApproval,
  candidate?: readonly PendingApproval[],
): readonly [PendingApproval, ...PendingApproval[]] {
  if (candidate !== undefined && candidate.length > 0) {
    const [first, ...rest] = candidate
    if (first !== undefined) return [first, ...rest]
  }
  return [primary]
}

/**
 * Render one pending approval or a unified multi-request DecisionTray across a
 * session and its child subagents, with risk badges, reversibility seals, and batch actions.
 * @param props - selector-matched request, optional queue override, and Slot props.
 * @returns The approval decision tray takeover.
 */
export function ApprovalPanel(props: ApprovalComposerProps) {
  const { matched, queue: explicitQueue, renderSlot, sessionId, t } = props
  const version = useSyncExternalStore(
    matched.subscribeQueue ?? NOOP_SUBSCRIBE,
    matched.queueVersion ?? ZERO_VERSION,
    matched.queueVersion ?? ZERO_VERSION,
  )
  const items = useMemo(() => {
    void version
    if (explicitQueue !== undefined) return nonEmptyQueue(matched, explicitQueue)
    return nonEmptyQueue(matched, matched.relatedQueue?.())
  }, [explicitQueue, matched, version])

  return (
    <ApprovalTrayFlow
      key={items.length > 1 ? `tray:${matched.sessionId}` : matched.key}
      items={items}
      openSessionId={sessionId}
      renderSlot={renderSlot}
      t={t}
    />
  )
}

function ApprovalTrayFlow({ items, openSessionId, renderSlot, t }: {
  items: readonly [PendingApproval, ...PendingApproval[]]
  /** The conversation on screen; a request from another one names its origin. */
  openSessionId: ApprovalComposerProps['sessionId']
  renderSlot: ApprovalComposerProps['renderSlot']
  t: ApprovalComposerProps['t']
}) {
  const primary = items[0]
  const [answering, setAnswering] = useState<ReadonlySet<string>>(() => new Set())
  const isTray = items.length > 1
  const recommended = items.filter(item => !answering.has(item.key) && isRecommendedAllow(item))
  const pendingItems = items.filter(item => !answering.has(item.key))

  const answerOne = (item: PendingApproval, outcome: ApprovalDecision): void => {
    setAnswering(prev => new Set([...prev, item.key]))
    void item.answer(outcome).catch(() => {
      setAnswering((prev) => {
        if (!prev.has(item.key)) return prev
        const next = new Set(prev)
        next.delete(item.key)
        return next
      })
    })
  }

  const answerMany = (targets: readonly PendingApproval[], outcome: ApprovalDecision): void => {
    if (targets.length === 0) return
    const keys = targets.map(item => item.key)
    setAnswering(prev => new Set([...prev, ...keys]))
    for (const item of targets) {
      void item.answer(outcome).catch(() => {
        setAnswering((prev) => {
          if (!prev.has(item.key)) return prev
          const next = new Set(prev)
          next.delete(item.key)
          return next
        })
      })
    }
  }

  useEffect(() => {
    if (isTray || answering.has(primary.key)) return undefined
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (event.key === 'a' || event.key === 'A') {
        event.preventDefault()
        answerOne(primary, 'allowed-once')
      } else if (event.key === 'r' || event.key === 'R') {
        event.preventDefault()
        answerOne(primary, 'rejected')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [isTray, primary, answering])

  return (
    <div className={css.root} data-approval-key={primary.key} data-tray={isTray ? 'multi' : 'single'}>
      <div className={css.card}>
        <div className={css.strip}>
          <span className={css.stripLead}>
            <span className={css.dot} />
            {isTray ? t('tray.pendingCount', { count: items.length }) : t('waiting')}
          </span>
          {isTray && (
            <div className={css.batchActions}>
              <Button
                variant="outline"
                size="sm"
                className={css.reject}
                disabled={pendingItems.length === 0}
                onClick={() => { answerMany(pendingItems, 'rejected') }}
              >
                {t('tray.rejectAll')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={recommended.length === 0}
                onClick={() => { answerMany(recommended, 'allowed-once') }}
              >
                {t('tray.allowRecommended')}
              </Button>
            </div>
          )}
        </div>
        <div
          className={css.body}
          data-approval-scroll=""
          tabIndex={0}
          role="group"
          aria-label={t('detail.aria')}
        >
          {items.map((item) => {
            const busy = answering.has(item.key)
            const detail = item.detail ?? (item.callId === undefined
              ? null
              : renderSlot('conversation.approval.detail', { callId: item.callId }))
            const fromSubagent = item.sessionId !== openSessionId
            const showOrigin = fromSubagent || (isTray && item.originSessionTitle !== undefined)
            const recommendReject = item.recommendation === 'reject'
              || (item.recommendation === undefined && item.riskLevel === 'high')
            const hasBadges = item.riskLevel !== undefined
              || item.reversible !== undefined
              || showOrigin
            // A fixed reason the Host names is shown in the reader's language; any other stays as written.
            const reason = item.reasonCode !== undefined && item.reasonCode in REASON_COPY
              ? t(REASON_COPY[item.reasonCode] as ApprovalKey, {
                ...manualNames(item.toolName, item.reason), ...envylockNames(item.reason), ...projectName(item.reason),
                ...sessionTitle(item.reason),
              })
              : item.reason
            const headline = item.summary ?? reason ?? t('escalation', { toolName: item.toolName })
            return (
              <div key={item.key} className={isTray ? css.trayItem : css.singleItem} data-risk={item.riskLevel}>
                {hasBadges && (
                  <div className={css.metaRow}>
                    {item.riskLevel !== undefined && (
                      <span className={css.riskBadge} data-risk={item.riskLevel}>
                        {t(RISK_COPY[item.riskLevel])}
                      </span>
                    )}
                    {item.reversible !== undefined && (
                      <span className={css.seal} data-reversible={String(item.reversible)}>
                        {t(item.reversible ? 'seal.reversible' : 'seal.irreversible')}
                      </span>
                    )}
                    {showOrigin && (
                      <span className={css.originTag}>
                        {item.originSessionTitle === undefined
                          ? t('origin.unnamed')
                          : t('origin.subagent', { title: item.originSessionTitle })}
                      </span>
                    )}
                  </div>
                )}
                <div className={css.headline}>{headline}</div>
                {item.summary !== undefined && reason !== undefined && reason !== item.summary && (
                  <div className={css.secondaryReason}>{reason}</div>
                )}
                {detail !== null && <div className={css.command}>{detail}</div>}
                {item.recommendation !== undefined && (
                  <div className={css.recommendation}>
                    {t(item.recommendation === 'allow-once' ? 'recommendation.allowOnce' : 'recommendation.reject')}
                  </div>
                )}
                {!isTray && <p className={css.consequence}>{t(isFirstUse(item) ? 'consequence.manual' : 'consequence')}</p>}
                {isTray && (
                  <div className={css.itemActions}>
                    <Button
                      variant={recommendReject ? 'primary' : 'outline'}
                      size="sm"
                      className={recommendReject ? undefined : css.reject}
                      disabled={busy}
                      onClick={() => { answerOne(item, 'rejected') }}
                    >
                      {t('reject')}
                    </Button>
                    <Button
                      variant={recommendReject ? 'outline' : 'primary'}
                      size="sm"
                      disabled={busy}
                      onClick={() => { answerOne(item, 'allowed-once') }}
                    >
                      {t(isFirstUse(item) ? 'allowHere' : 'allowOnce')}
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        {!isTray && (
          <div className={css.actionRow}>
            <Button
              variant="outline"
              className={css.reject}
              disabled={answering.has(primary.key)}
              onClick={() => { answerOne(primary, 'rejected') }}
            >
              {t('reject')}
            </Button>
            <Button
              variant="primary"
              disabled={answering.has(primary.key)}
              onClick={() => { answerOne(primary, 'allowed-once') }}
            >
              {t(isFirstUse(primary) ? 'allowHere' : 'allowOnce')}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
