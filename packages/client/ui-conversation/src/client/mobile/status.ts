/** What the phone status strip says about the agent, derived from session facts. */

import type { TodoItem } from '@eddym06/traceagent-tool-todo/client'

/** Strip content for one moment of a session. */
export interface StatusView {
  readonly state: 'run' | 'wait' | 'idle'
  /** Headline text key or the active task's own text. */
  readonly headline: { readonly key: 'mobile.status.working' | 'mobile.status.waiting' } | { readonly text: string }
  /** Step counters for the secondary line, absent without a plan. */
  readonly step: { readonly done: number; readonly total: number } | undefined
  /** Fraction 0..1 of the plan completed, absent without a plan. */
  readonly progress: number | undefined
}

/**
 * Derive the strip from session facts: a pending approval outranks a running turn, and a plan supplies the
 * active task name and the progress fraction.
 * @param running - a turn is in flight.
 * @param pendingInteraction - an approval or question awaits the user.
 * @param todos - the session's plan, when the agent keeps one.
 * @returns the strip view; `idle` when nothing runs and nothing waits.
 */
export function statusView(running: boolean, pendingInteraction: boolean, todos: readonly TodoItem[] | undefined): StatusView {
  const plan = todos ?? []
  const done = plan.filter(item => item.status === 'completed').length
  const step = plan.length === 0 ? undefined : { done: Math.min(done + 1, plan.length), total: plan.length }
  const progress = plan.length === 0 ? undefined : done / plan.length
  if (pendingInteraction) return { state: 'wait', headline: { key: 'mobile.status.waiting' }, step, progress }
  if (!running) return { state: 'idle', headline: { key: 'mobile.status.working' }, step, progress }
  const active = plan.find(item => item.status === 'in_progress')
  return {
    state: 'run',
    headline: active === undefined ? { key: 'mobile.status.working' } : { text: active.content },
    step,
    progress,
  }
}
