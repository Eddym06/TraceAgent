// Session stats under the composer, split into two icon pills: a gauge pill
// (turn/step counts + output speed) opening the time-and-speed dialog, and a
// database pill (total tokens + cache hit) opening the token-usage dialog.
// Settled-node identity prevents stream-delta updates from rerendering the row.
// Mounted on 'conversation.composer.dock' so it sticks with the composer in the
// active conversation scrollport (see ConversationRoot data-conversation-scroll).

import { memo, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconBranchOutline16, IconDatabaseOutline16, IconGaugeOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { UseProjection } from '@eddym06/traceagent-api-session-controller/client'
import type { SnapshotSelectorHook } from '@eddym06/traceagent-client-ui-slots'
// Type-only: merges the sessionStats key into SessionProjectionMap for useProjection.
import type {} from '@eddym06/traceagent-session-stats/client'
import type { TokenUsageProjection } from '@eddym06/traceagent-token-meter/client'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ChatSnapshot } from '../contract/snapshot.ts'
import { formatTokensPerSecond } from './message-chrome.ts'
import { assistantStepReading } from '../contract/turn-metrics.ts'
import { formatElapsed } from './use-elapsed.ts'
import { formatCacheHitPercent, formatExactTokens, formatTokens } from './token-format.ts'
import { MEASURE_STYLE, useStatDialog } from './stat-dialog.ts'
import { latestWorkspaceEntry, workspaceUndoState, type WorkspaceMode } from './workspace-mode.ts'
import { isUndone, useUndoneRevision } from './undo-state.ts'
import { reasonText } from './undo-dialog.tsx'
import { formatUsd, estimateTurnCostUsd } from './cost.ts'
import { useModelPricing } from './pricing-store.ts'
import type { ModelPrice } from '../../chat-settings.ts'
import type { TokenUsage } from '@eddym06/traceagent-llm/types'
import type { TurnLimitAlert } from '../contract/chat-nodes.ts'
import css from './StatsPills.module.css'
import dialogCss from './stat-dialog.module.css'

interface WindowStats {
  turns: number
  steps: number
  /** Summed request wall time (step/start → assistant/message); 0 when no node carries timing. */
  llmMs: number
  /** Summed tool wall time (tool/call → tool/result); 0 when no pair is in-window. */
  toolMs: number
  /** Summed first-token latency over `ttftSteps`; 0 when no step records it. */
  ttftMs: number
  /** Steps carrying a recorded TTFT. */
  ttftSteps: number
  /** Summed decode wall time over steps that also report output tokens. */
  decodeMs: number
  /** Summed output tokens over the same decode-timed steps. */
  decodeTokens: number
}

/**
 * Fold assistant and tool-result nodes into window-scoped display totals —
 * the FALLBACK for assemblies without the `sessionStats` projection.
 *
 * Every displayed figure rides that durable whole-log projection (and token
 * accounting rides `tokenUsage`) because the window is paged and compaction
 * rewrites it; this fold answers "what is on screen" only when no projection
 * value is served. Its field names deliberately mirror the projection's so
 * the two swap wholesale.
 * @param nodes - snapshot nodes.
 * @returns fallback counts and summed wall times.
 */
export function deriveStats(nodes: ChatSnapshot['legacy']['nodes']): WindowStats {
  const turns = new Set<number>()
  let steps = 0
  let llmMs = 0
  let toolMs = 0
  let ttftMs = 0
  let ttftSteps = 0
  let decodeMs = 0
  let decodeTokens = 0
  for (const node of nodes) {
    if (node.kind === 'tool-result') {
      if (node.callTime !== null) toolMs += Math.max(0, node.time - node.callTime)
      continue
    }
    if (node.kind !== 'assistant') continue
    turns.add(node.turn)
    steps += 1
    if (node.timing !== undefined && node.timing.stepStartTime !== null) {
      llmMs += Math.max(0, node.timing.completedTime - node.timing.stepStartTime)
    }
    const reading = assistantStepReading(node)
    if (reading.ttftMs !== null) {
      ttftMs += reading.ttftMs
      ttftSteps += 1
    }
    if (reading.decodeMs !== null && reading.outputTokens !== null) {
      decodeMs += reading.decodeMs
      decodeTokens += reading.outputTokens
    }
  }
  return { turns: turns.size, steps, llmMs, toolMs, ttftMs, ttftSteps, decodeMs, decodeTokens }
}

/**
 * Compact duration: 45.2s under a minute, 2m42s from there on.
 * @param ms - duration in milliseconds.
 * @returns display string.
 */
export function formatDuration(ms: number, t: ChatViewSlotProps['t']): string {
  const s = ms / 1_000
  if (s < 60) return t('duration.compactSeconds', { seconds: Math.round(s * 10) / 10 })
  const whole = Math.round(s)
  return t('duration.compactMinutes', {
    minutes: Math.floor(whole / 60),
    seconds: whole % 60,
  })
}

/**
 * Display-ready cache-hit share of prompt-side input over the whole durable log.
 * @param usage - the session's token-usage projection value.
 * @returns integer text when integer rounding stays below 100, otherwise the
 * minimum decimal precision that still rounds below 100; a full hit returns
 * 100, and no billed input returns null.
 */
export function cacheHitPercent(usage: TokenUsageProjection): string | null {
  const denominator = billedInputTokens(usage)
  return formatCacheHitPercent(usage.cacheReadTokens, denominator)
}

/**
 * Sum the three disjoint prompt-side billing buckets.
 * @param usage - the session's token-usage projection value.
 * @returns billed input tokens.
 */
export function billedInputTokens(usage: TokenUsageProjection): number {
  return usage.uncachedInputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
}

/** Props: the conversation-snapshot selector plus the projection read seat. */
export interface StatsPillsProps {
  useChat: SnapshotSelectorHook<ChatSnapshot>
  useProjection: UseProjection
  /** Session owning the turns the workspace pill describes. */
  sessionId: string
  /** The owning dock's locale seat. */
  t: ChatViewSlotProps['t']
}

function exactCount(value: number, t: ChatViewSlotProps['t']): string {
  return t('message.turnUsage.count', { count: formatExactTokens(value, t) })
}

/** External open state one pill's dialog reads and writes (the row's exclusive slot). */
type PillDialog = Pick<ReturnType<typeof useStatDialog>, 'open' | 'setOpen'>

/**
 * Milliseconds of work across every turn: each closed turn's own span plus the running one.
 * @param turns - the timeline's turn order and records.
 * @returns the summed duration and the latest turn's duration.
 */
function turnDurations(turns: ChatSnapshot['timeline'], now: number): { total: number; last: number; open: boolean } {
  let total = 0
  let last = 0
  let open = false
  for (const id of turns.turnOrder) {
    const turn = turns.turns.get(id)
    if (turn?.start?.time === undefined) continue
    const running = turn.status === 'open'
    const end = turn.end?.time ?? (running ? now : undefined)
    // A turn that closed without recording its end contributes nothing: its span is unknown.
    if (end === undefined) continue
    open ||= running
    const span = Math.max(0, end - turn.start.time)
    total += span
    last = span
  }
  return { total, last, open }
}

/**
 * How long the session has worked in total, refreshed every second while a turn runs.
 * @param turns - the timeline's turn order and records.
 * @returns the summed milliseconds across turns.
 */
function useTotalElapsed(turns: ChatSnapshot['timeline']): { total: number; last: number } {
  const running = turns.turnOrder.some(id => turns.turns.get(id)?.status === 'open')
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [running])
  return turnDurations(turns, now)
}

/** A 14px clock face drawn in the pill's current colour. */
function ClockGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.6V8l2.3 1.4" />
    </svg>
  )
}

/**
 * The session's worked time as a button: the pill reads the total across every turn and the dialog splits it
 * into the total and the latest turn.
 */
function ClockPill({ turns, t, dialog }: {
  turns: ChatSnapshot['timeline']
  t: ChatViewSlotProps['t']
  dialog: PillDialog
}) {
  const total = useTotalElapsed(turns)
  const { last } = total
  const { open, setOpen, rootRef, panelRef, pos } = useStatDialog(dialog)
  const text = formatElapsed(total.total)
  return (
    <span ref={rootRef} className={css.anchor}>
      <button
        type="button"
        className={css.pill}
        data-turn-clock
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('stats.clock')}
        aria-label={`${t('stats.clock')}: ${text}`}
        onClick={() => { setOpen(!open) }}
      >
        <ClockGlyph />
        <span className={css.label}>{text}</span>
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          className={dialogCss.panel}
          role="dialog"
          aria-label={t('stats.clock')}
          style={pos ?? MEASURE_STYLE}
        >
          <div className={dialogCss.title}>
            <span className={dialogCss.titleLabel}>
              <ClockGlyph />
              {t('stats.clock')}
            </span>
            <span className={dialogCss.titleValue}>{text}</span>
          </div>
          <div className={dialogCss.titleRule} aria-hidden />
          <dl className={dialogCss.details} data-session-clock-details>
            <dt>{t('stats.clock.total')}</dt>
            <dd>{formatElapsed(total.total)}</dd>
            <dt>{t('stats.clock.last')}</dt>
            <dd>{formatElapsed(last)}</dd>
            <dt>{t('stats.clock.turns')}</dt>
            <dd>{String(turns.turnOrder.length)}</dd>
          </dl>
        </div>,
        document.body,
      )}
    </span>
  )
}

function TimePill({ stats, t, dialog }: {
  stats: WindowStats
  t: ChatViewSlotProps['t']
  dialog: PillDialog
}) {
  const { open, setOpen, rootRef, panelRef, pos } = useStatDialog(dialog)
  const counts = t('stats.counts', {
    turns: t(stats.turns === 1 ? 'stats.turns.one' : 'stats.turns.other', { count: stats.turns }),
    steps: t(stats.steps === 1 ? 'stats.steps.one' : 'stats.steps.other', { count: stats.steps }),
  })
  const tps = stats.decodeMs > 0
    ? t('message.tokensPerSecond', {
      tps: formatTokensPerSecond(stats.decodeTokens / (stats.decodeMs / 1_000)),
    })
    : null
  const label = (
    <span className={css.label}>
      {counts}
      {tps !== null && (
        <>
          <span className={css.sep} aria-hidden>·</span>
          {tps}
        </>
      )}
    </span>
  )
  // A window without one timed figure has no dialog rows to show, so the pill
  // stays a plain reading instead of a button opening an empty dialog.
  if (stats.llmMs <= 0 && stats.toolMs <= 0 && stats.ttftSteps <= 0 && stats.decodeMs <= 0) {
    return (
      <span className={css.anchor}>
        <span className={css.pill}>
          <IconGaugeOutline16 />
          {label}
        </span>
      </span>
    )
  }
  return (
    <span ref={rootRef} className={css.anchor}>
      <button
        type="button"
        className={css.pill}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={tps === null ? counts : `${counts} · ${tps}`}
        onClick={() => { setOpen(!open) }}
      >
        <IconGaugeOutline16 />
        {label}
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          className={dialogCss.panel}
          role="dialog"
          aria-label={t('stats.dialog.title')}
          style={pos ?? MEASURE_STYLE}
        >
          <div className={dialogCss.title}>
            <span className={dialogCss.titleLabel}>
              <IconGaugeOutline16 />
              {t('stats.dialog.title')}
            </span>
          </div>
          <div className={dialogCss.titleRule} aria-hidden />
          <dl className={dialogCss.details} data-session-stats-details>
            {stats.llmMs > 0 && (
              <>
                <dt>{t('stats.dialog.llmTime')}</dt>
                <dd>{formatDuration(stats.llmMs, t)}</dd>
              </>
            )}
            {stats.toolMs > 0 && (
              <>
                <dt>{t('stats.dialog.toolTime')}</dt>
                <dd>{formatDuration(stats.toolMs, t)}</dd>
              </>
            )}
            {stats.ttftSteps > 0 && (
              <>
                <dt>{t('stats.dialog.ttft')}</dt>
                <dd>{formatDuration(stats.ttftMs / stats.ttftSteps, t)}</dd>
              </>
            )}
            {stats.decodeMs > 0 && (
              <>
                <dt>{t('stats.dialog.speed')}</dt>
                <dd>{t('message.tokensPerSecond', {
                  tps: formatTokensPerSecond(stats.decodeTokens / (stats.decodeMs / 1_000)),
                })}</dd>
              </>
            )}
          </dl>
        </div>,
        document.body,
      )}
    </span>
  )
}

/**
 * Estimate cumulative billed USD across settled assistant steps when `pricing`
 * covers every billed route; returns `undefined` when unconfigured or incomplete.
 * @param nodes - settled legacy conversation nodes.
 * @param pricing - configured USD-per-million-token table.
 * @returns cumulative session cost in USD, or `undefined`.
 */
export function deriveSessionCostUsd(
  nodes: ChatSnapshot['legacy']['nodes'],
  pricing: Readonly<Record<string, ModelPrice>>,
): number | undefined {
  if (Object.keys(pricing).length === 0) return undefined
  let total = 0
  let anyPriced = false
  for (const node of nodes) {
    if (node.kind !== 'assistant' || node.usage === undefined) continue
    const raw = node.usage as Partial<TokenUsage>
    if (typeof raw.inputTokens !== 'number' || typeof raw.outputTokens !== 'number') continue
    if (node.provenance === undefined) return undefined
    const cacheReadTokens = typeof raw.cacheReadTokens === 'number' ? raw.cacheReadTokens : undefined
    const cacheWriteTokens = typeof raw.cacheWriteTokens === 'number' ? raw.cacheWriteTokens : undefined
    const totalTokens = typeof raw.totalTokens === 'number'
      ? raw.totalTokens
      : raw.inputTokens + raw.outputTokens + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0)
    const cost = estimateTurnCostUsd({
      uncachedInputTokens: raw.inputTokens,
      outputTokens: raw.outputTokens,
      totalTokens,
      ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
      ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
      routes: [node.provenance],
    }, pricing)
    if (cost === undefined) return undefined
    total += cost
    anyPriced = true
  }
  return anyPriced ? total : undefined
}

function formatLimitMetric(alert: TurnLimitAlert, t: ChatViewSlotProps['t']): string {
  switch (alert.metric) {
    case 'minutes':
      return t('stats.limit.metric.minutes', { current: alert.current.toFixed(1), limit: String(alert.limit) })
    case 'steps':
      return t('stats.limit.metric.steps', { current: String(alert.current), limit: String(alert.limit) })
    case 'usd':
      return t('stats.limit.metric.usd', { current: formatUsd(alert.current), limit: alert.limit.toFixed(2) })
  }
}

function LimitPill({ alert, t }: {
  alert: TurnLimitAlert
  t: ChatViewSlotProps['t']
}) {
  const metricText = formatLimitMetric(alert, t)
  const label = alert.stage === 'reached'
    ? t('stats.limit.reached', { metric: metricText })
    : t('stats.limit.warn', { percent: String(Math.round(alert.warnAt * 100)), metric: metricText })
  return (
    <span className={css.limitPill} data-stage={alert.stage} role="status">
      <span className={css.label}>{label}</span>
    </span>
  )
}

function UsagePill({ usage, costUsd, t, dialog }: {
  usage: TokenUsageProjection
  costUsd: number | undefined
  t: ChatViewSlotProps['t']
  dialog: PillDialog
}) {
  const { open, setOpen, rootRef, panelRef, pos } = useStatDialog(dialog)
  // Same aggregate as the Turn pill's totalTokens: every prompt-side billing bucket plus output.
  const total = billedInputTokens(usage) + usage.outputTokens
  const totalText = t('message.turnUsage.count', { count: formatTokens(total, t) })
  const cacheHit = cacheHitPercent(usage)
  const cacheHitText = cacheHit !== null ? t('stats.cacheHit', { percent: cacheHit }) : null
  const costText = costUsd !== undefined ? t('stats.cost', { usd: formatUsd(costUsd) }) : null
  const ariaSegments = [totalText, cacheHitText, costText].filter((s): s is string => s !== null)
  return (
    <span ref={rootRef} className={css.anchor}>
      <button
        type="button"
        className={css.pill}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaSegments.join(' · ')}
        onClick={() => { setOpen(!open) }}
      >
        <IconDatabaseOutline16 />
        <span className={css.label}>
          {totalText}
          {cacheHitText !== null && (
            <>
              <span className={css.sep} aria-hidden>·</span>
              {cacheHitText}
            </>
          )}
          {costText !== null && (
            <>
              <span className={css.sep} aria-hidden>·</span>
              {costText}
            </>
          )}
        </span>
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          className={dialogCss.panel}
          role="dialog"
          aria-label={t('stats.dialog.usageTitle')}
          style={pos ?? MEASURE_STYLE}
        >
          <div className={dialogCss.title}>
            <span className={dialogCss.titleLabel}>
              <IconDatabaseOutline16 />
              {t('stats.dialog.usageTitle')}
            </span>
            <span className={dialogCss.titleValue}>{exactCount(total, t)}</span>
          </div>
          <div className={dialogCss.titleRule} aria-hidden />
          {/* jscpd:ignore-start -- the session-total bucket rows deliberately mirror
              TurnUsagePanel's per-turn dl: same skin, different data contract (the
              buckets are always present here; per-turn fields are optional). A
              session that never wrote cache drops the row, as the per-turn panel
              drops its absent fields. */}
          <dl className={dialogCss.details} data-session-stats-usage>
            {cacheHit !== null && (
              <>
                <dt>{t('message.turnUsage.cacheHit')}</dt>
                <dd>{`${cacheHit}%`}</dd>
              </>
            )}
            <dt>{t('message.turnUsage.input')}</dt>
            <dd>{exactCount(usage.uncachedInputTokens, t)}</dd>
            <dt>{t('message.turnUsage.cacheRead')}</dt>
            <dd>{exactCount(usage.cacheReadTokens, t)}</dd>
            {usage.cacheWriteTokens !== 0 && (
              <>
                <dt>{t('message.turnUsage.cacheWrite')}</dt>
                <dd>{exactCount(usage.cacheWriteTokens, t)}</dd>
              </>
            )}
            <dt>{t('message.turnUsage.output')}</dt>
            <dd>{exactCount(usage.outputTokens, t)}</dd>
            {costText !== null && (
              <>
                <dt>{t('stats.dialog.cost')}</dt>
                <dd>{costText}</dd>
              </>
            )}
          </dl>
          {/* jscpd:ignore-end */}
        </div>,
        document.body,
      )}
    </span>
  )
}

/** Names how the latest turn treated the workspace; read-only, with the reason in its tooltip. */
export function WorkspacePill({ mode, undone = false, t }: {
  mode: WorkspaceMode
  /** Whether this tab already undid the turn that states the mode. */
  undone?: boolean
  t: ChatViewSlotProps['t']
}) {
  const undo = mode.kind === 'in-place' ? workspaceUndoState(mode) : undefined
  const reason = mode.kind === 'in-place' ? mode.undo?.reasons[0] : undefined
  const label = undone
    ? t('stats.workspace.undone')
    : mode.kind === 'isolated'
      ? t('stats.workspace.isolated')
      : mode.kind === 'in-place'
        ? undo === 'tracking' ? t('stats.workspace.undoable')
          : undo === 'partial' ? t('stats.workspace.partial')
            : undo === 'unavailable' ? t('stats.workspace.noUndo')
              : t('stats.workspace.inPlace')
        : t('stats.workspace.limited')
  const hint = undone
    ? t('stats.workspace.undoneHint')
    : mode.kind === 'isolated'
      ? t('stats.workspace.isolatedHint')
      : mode.kind !== 'in-place'
        ? t('stats.workspace.limitedHint')
        : undo === 'tracking'
          ? t('stats.workspace.undoableHint')
          : undo === 'partial'
            ? t('stats.workspace.partialHint', { reason: reason === undefined ? '' : reasonText(reason, t) })
            : undo === 'unavailable'
              ? t('stats.workspace.noUndoHint', { reason: reason === undefined ? '' : reasonText(reason, t) })
              : t('stats.workspace.inPlaceHint')
  return (
    <span className={css.anchor}>
      <span
        className={css.pill}
        data-workspace-mode={mode.kind}
        data-undo-state={undo ?? undefined}
        title={hint}
        aria-label={`${label}. ${hint}`}
      >
        <IconBranchOutline16 />
        <span className={css.label}>{label}</span>
      </span>
    </span>
  )
}

export const StatsPills = memo(function StatsPills({ useChat, useProjection, sessionId, t }: StatsPillsProps) {
  const settledNodes = useChat(s => s.legacy.nodes)
  const timeline = useChat(s => s.timeline)
  const pricing = useModelPricing()
  const costUsd = useMemo(() => deriveSessionCostUsd(settledNodes, pricing), [settledNodes, pricing])
  const latestTurnId = timeline.turnOrder.at(-1)
  const latestTurn = latestTurnId !== undefined ? timeline.turns.get(latestTurnId) : undefined
  const limitAlert = latestTurn?.data.get('turn-limit')
  const workspace = useMemo(() => latestWorkspaceEntry(timeline.turnOrder, timeline.turns), [timeline])
  // Re-render when this tab records an undo, so the pill stops saying the turn can be undone.
  useUndoneRevision()
  const undone = workspace !== null && isUndone(sessionId, workspace.turn)
  const usage = useProjection('tokenUsage')
  // One exclusive slot for both dialogs: opening either pill closes the other.
  const [openPill, setOpenPill] = useState<'time' | 'usage' | 'clock' | null>(null)
  // Every figure rides the durable sessionStats projection, so paging and
  // compaction cannot change any of them; an assembly without the unit falls
  // back to the window-scoped fold wholesale (same field names), paid only
  // while no projection value is served.
  const projected = useProjection('sessionStats')
  const stats = useMemo(() => projected ?? deriveStats(settledNodes), [projected, settledNodes])
  // Gated on actual token activity: a session whose steps all settled without
  // billing (e.g. every request failed) shows its counts without a usage pill.
  const hasTokens = usage !== undefined
    && (billedInputTokens(usage) > 0 || usage.outputTokens > 0)
  // A turn with a start but no known end (closed without one, or never started) yields no span, and the
  // clock stays out of the row entirely rather than claiming zero.
  const clockTotals = turnDurations(timeline, Date.now())
  const hasClock = clockTotals.total > 0 || clockTotals.open
  if (stats.steps === 0 && !hasTokens && workspace === null && !hasClock && limitAlert === undefined) return null
  // data-composer-stats: InputBar's `.root:has([data-composer-stats])` rule
  // tightens the composer's bottom clearance only while this row renders.
  return (
    <div className={css.root} data-composer-stats>
      {hasClock && (
        <ClockPill
          turns={timeline}
          t={t}
          dialog={{
            open: openPill === 'clock',
            setOpen: (open) => { setOpenPill(open ? 'clock' : null) },
          }}
        />
      )}
      {stats.steps > 0 && (
        <TimePill
          stats={stats}
          t={t}
          dialog={{
            open: openPill === 'time',
            setOpen: (open) => { setOpenPill(open ? 'time' : null) },
          }}
        />
      )}
      {workspace !== null && <WorkspacePill mode={workspace.mode} undone={undone} t={t} />}
      {hasTokens && (
        <UsagePill
          usage={usage}
          costUsd={costUsd}
          t={t}
          dialog={{
            open: openPill === 'usage',
            setOpen: (open) => { setOpenPill(open ? 'usage' : null) },
          }}
        />
      )}
      {limitAlert !== undefined && <LimitPill alert={limitAlert} t={t} />}
    </div>
  )
})
