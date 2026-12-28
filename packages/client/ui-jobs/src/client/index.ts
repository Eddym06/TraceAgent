/**
 * Background-job plugin, browser half: contributes the Background Tasks block
 * of the header's Overview menu, which renders this session's `ctx.jobs` records. The data arrives entirely
 * through the `jobsBySession` list mirror, so the plugin issues no RPC and
 * holds no state of its own beyond popover visibility.
 *
 * Also fires browser Notification API notifications when a job settles
 * while the tab is not the active document (requires the user to grant
 * notification permission; silently skipped when denied or unsupported).
 */
import type { Context as ClientContext } from '@eddym06/cordis'
import { TasksSection, type TasksSectionInjected } from './TasksSection.tsx'
import { BackgroundChip, type BackgroundChipInjected } from './BackgroundChip.tsx'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '@eddym06/traceagent-client-ui-sidebar-terminal/client'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type {} from '@eddym06/traceagent-client-locale/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import { notify } from './notify.ts'
import { NotifyChip } from './NotifyChip.tsx'
import { en, NS, es, type JobKey } from './locales.ts'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Background-job list copy. */
    'job': JobKey
  }
}

export type { NotifyChipProps } from './NotifyChip.tsx'
export type { TasksSectionInjected, TasksSectionProps } from './TasksSection.tsx'
export type { BackgroundChipInjected, BackgroundChipProps } from './BackgroundChip.tsx'

/** Required services for locale registration and header-slot contribution. */
export const inject = ['sessions', 'slots', 'locale', 'sidebarRight', 'remote', 'remote.session']

/** Terminal statuses: transitions into these fire a browser notification. */
const SETTLED: ReadonlySet<string> = new Set(['completed', 'killed', 'failed'])

/** Request permission once (only if Notification API is available and not yet granted/denied). */
function requestPermissionOnce(): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'default') return
  void Notification.requestPermission()
}

/** A short two-note chime, so a finished turn is heard as well as seen; silent where audio is unavailable. */
export function chime(): void {
  try {
    const Audio = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext
    if (Audio === undefined) return
    const audio = new Audio()
    const gain = audio.createGain()
    gain.gain.value = 0.08
    gain.connect(audio.destination)
    for (const [index, hz] of [660, 880].entries()) {
      const note = audio.createOscillator()
      note.frequency.value = hz
      note.connect(gain)
      note.start(audio.currentTime + index * 0.14)
      note.stop(audio.currentTime + index * 0.14 + 0.12)
    }
    setTimeout(() => { void audio.close() }, 600)
  } catch {
    // Autoplay rules or a missing audio device: the notification still carries the news.
  }
}

/**
 * Client plugin body: register the dictionaries, the header action, and the
 * browser-notification watcher.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-job: dictionaries')
  ctx.effect(() => ctx.slots.inject(
    'sidebar.right.overview.tasks',
    () => ctx.slots.register({
      name: 'sidebar.right.overview.tasks',
      id: 'job-list',
      order: 10,
      locale: NS,
      inject: (): TasksSectionInjected => ({
        openOutput: (sessionId, jobId) => { ctx.sidebarRight.openTabIn(sessionId, 'job-output', { params: { jobId } }) },
      }),
    }, TasksSection),
  ), 'ui-job: overview tasks block')

  // The phone header's Background chip: the same jobs, plus running subagents, with Stop.
  ctx.effect(() => ctx.slots.inject(
    'conversation.session.header.mobile',
    () => ctx.slots.register({
      name: 'conversation.session.header.mobile',
      id: 'background-chip',
      order: 10,
      locale: NS,
      inject: (): BackgroundChipInjected => ({
        stopJob: (sessionId, jobId) => {
          void ctx.remote.session.jobKill({ sessionId, jobId: jobId as never })
        },
        stopSubagent: (subagentId) => {
          void ctx.sessions.scope(subagentId)?.get('conversation')?.cancel()
        },
      }),
    }, BackgroundChip),
  ), 'ui-job: phone background chip')

  ctx.effect(() => ctx.slots.inject(
    'conversation.session.header.mobile',
    () => ctx.slots.register({
      name: 'conversation.session.header.mobile',
      id: 'notify-chip',
      order: 20,
      locale: NS,
    }, NotifyChip),
  ), 'ui-job: phone notification button')

  // Browser notifications for settled jobs.
  // Track the last-seen status per job id so we fire exactly once per transition.
  const seenStatuses = new Map<string, string>()

  ctx.effect(() => {
    requestPermissionOnce()
    const t = ctx.locale.bind(NS) as (key: JobKey, vars?: Record<string, unknown>) => string
    const unsubscribe = ctx.sessions.list.subscribe(() => {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
      // Skip when the tab is visible — the job row in the UI is already in view.
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') return
      const state = ctx.sessions.list.getSnapshot()
      for (const jobs of Object.values(state.jobsBySession)) {
        for (const job of jobs) {
          const prev = seenStatuses.get(job.id)
          seenStatuses.set(job.id, job.status)
          if (prev === undefined || prev === job.status) continue
          if (!SETTLED.has(job.status)) continue
          const body = job.status === 'completed'
            ? t('notify.completed', { label: job.label })
            : job.status === 'failed'
              ? t('notify.failed', { label: job.label })
              : t('notify.killed', { label: job.label })
          notify(t('notify.title'), { body, tag: job.id })
        }
      }
    })
    return unsubscribe
  }, 'ui-job: browser notifications')

  // The desktop shell keeps the page of a minimized window while this mark is present,
  // because the notifications below and above come from the page.
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const root = document.documentElement
    const mark = (): void => {
      const { byId, jobsBySession } = ctx.sessions.list.getSnapshot()
      root.toggleAttribute('data-ta-working', Object.values(byId).some(summary => summary.running)
        || Object.values(jobsBySession).some(jobs => jobs.some(job => !SETTLED.has(job.status))))
    }
    mark()
    const unsubscribe = ctx.sessions.list.subscribe(mark)
    return () => {
      unsubscribe()
      root.removeAttribute('data-ta-working')
    }
  }, 'ui-job: working mark')

  // A turn that ends while this tab is in the background: the user is elsewhere, so say so.
  const wasRunning = new Map<string, boolean>()
  ctx.effect(() => {
    const t = ctx.locale.bind(NS) as (key: JobKey, vars?: Record<string, unknown>) => string
    return ctx.sessions.list.subscribe(() => {
      const { byId } = ctx.sessions.list.getSnapshot()
      for (const [id, summary] of Object.entries(byId)) {
        const before = wasRunning.get(id)
        wasRunning.set(id, summary.running)
        if (before !== true || summary.running) continue
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') continue
        chime()
        notify(t('notify.title'), { body: t('notify.turnDone', { title: summary.displayTitle }), tag: `turn:${id}` })
      }
    })
  }, 'ui-job: turn-finished notifications')

  ctx.inject(['uiSession'], (inner) => {
    const notifiedKeys = new Set<string>()
    inner.effect(() => {
      const t = inner.locale.bind(NS) as (key: JobKey, vars?: Record<string, unknown>) => string
      return inner.uiSession.pendingInteractions.subscribe(() => {
        const snapshot = inner.uiSession.pendingInteractions.getSnapshot()
        const activeKeys = new Set<string>()
        const hidden = typeof document !== 'undefined'
          && (document.visibilityState !== 'visible'
            || (typeof document.hasFocus === 'function' && !document.hasFocus()))
        const { byId, current: activeSessionId } = inner.sessions.list.getSnapshot()
        for (const [sessionId, interaction] of snapshot.entries()) {
          if (interaction.kind !== 'approval') continue
          activeKeys.add(interaction.key)
          if (notifiedKeys.has(interaction.key)) continue
          notifiedKeys.add(interaction.key)
          if (!hidden && (activeSessionId === undefined || activeSessionId === sessionId)) continue
          chime()
          const toolName = (interaction as { toolName?: string }).toolName ?? ''
          const title = byId[sessionId]?.displayTitle
          const body = title !== undefined && title !== ''
            ? t('notify.approvalNeeded', { toolName, title })
            : t('notify.approvalTool', { toolName })
          notify(t('notify.title'), { body, tag: interaction.key })
        }
        for (const key of [...notifiedKeys]) {
          if (!activeKeys.has(key)) notifiedKeys.delete(key)
        }
      })
    }, 'ui-job: approval notifications')
  })
}
