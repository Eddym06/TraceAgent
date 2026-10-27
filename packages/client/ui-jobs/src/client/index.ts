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
import type {} from '@eddym06/traceagent-client-ui-sidebar-terminal/client'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type {} from '@eddym06/traceagent-client-locale/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import { en, NS, es, type JobKey } from './locales.ts'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Background-job list copy. */
    'job': JobKey
  }
}

export type { TasksSectionInjected, TasksSectionProps } from './TasksSection.tsx'

/** Required services for locale registration and header-slot contribution. */
export const inject = ['sessions', 'slots', 'locale', 'sidebarRight']

/** Terminal statuses: transitions into these fire a browser notification. */
const SETTLED: ReadonlySet<string> = new Set(['completed', 'killed', 'failed'])

/** Request permission once (only if Notification API is available and not yet granted/denied). */
function requestPermissionOnce(): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'default') return
  void Notification.requestPermission()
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
          try {
            new Notification(t('notify.title'), { body, tag: job.id })
          } catch {
            // Notification constructor can throw in some restricted contexts.
          }
        }
      }
    })
    return unsubscribe
  }, 'ui-job: browser notifications')
}
