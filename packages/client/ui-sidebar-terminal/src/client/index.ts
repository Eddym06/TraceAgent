/**
 * Browser half: register `terminal` and `job-output` as right-Sidebar tab types
 * and the Terminal row of the header Overview menu.
 *
 * The terminal is the shell of the person at the screen — full access, outside
 * the sandbox of the agent — kept alive by the Host and replayed on reattach.
 * The task-output tab shows what a background task prints, read without taking
 * it from the model, with a Stop button.
 */
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type {} from '@eddym06/traceagent-client-ui-theme/client'
import {
  JOB_OUTPUT_ID, TERMINAL_ID, TERMINAL_KIND, jobOutputDefinition, terminalDefinition,
} from './definition.tsx'
import { JobOutputBody, type JobOutputBodyInjected } from './JobOutputBody.tsx'
import { en, NS, es } from './locales.ts'
import { TerminalOverviewRow, type TerminalOverviewRowInjected } from './OverviewRow.tsx'
import { TerminalBody, type TerminalBodyInjected, type TerminalFrame, type TerminalScheme } from './TerminalBody.tsx'
import { TerminalDynamics } from './TerminalDynamics.tsx'

export { JOB_OUTPUT_KIND, TERMINAL_KIND } from './definition.tsx'
export type { SidebarTerminalKey } from './locales.ts'
export type { JobOutputBodyInjected, JobOutputBodyProps, JobReading } from './JobOutputBody.tsx'
export type { TerminalBodyInjected, TerminalBodyProps, TerminalFrame, TerminalScheme } from './TerminalBody.tsx'
export type { TerminalOverviewRowInjected, TerminalOverviewRowProps } from './OverviewRow.tsx'

/** Required browser services: the tab registry and navigation, slots, copy, the Remote, and the theme. */
export const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'remote', 'remote.session', 'theme']

/** The message of a failed Remote result. */
function failureMessage(result: { readonly ok: false; readonly error: { readonly message: string } }): string {
  return result.error.message
}

/**
 * Client plugin body: register both types, their dictionaries and bodies, and the Overview row.
 * @param ctx - client root context carrying the registry, the slots, the Remote face, and the theme.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.sidebarRightTabs.register(terminalDefinition(t)), 'ui-sidebar-terminal: terminal type')
  ctx.effect(() => ctx.sidebarRightTabs.register(jobOutputDefinition(t)), 'ui-sidebar-terminal: job-output type')
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-sidebar-terminal: dictionaries')

  const scheme = (): TerminalScheme => ctx.theme.getTheme().active.colorScheme
  const terminal: TerminalBodyInjected = {
    open: async (sessionId, terminalId, cols, rows) => {
      const result = await ctx.remote.session.terminalOpen({ sessionId: sessionId as never, terminalId, cols, rows })
      return result.ok ? undefined : failureMessage(result)
    },
    stream: (sessionId, terminalId, signal): AsyncIterable<TerminalFrame> =>
      ctx.remote.session.terminalStream({ sessionId: sessionId as never, terminalId }, signal),
    write: (sessionId, terminalId, data) => {
      void ctx.remote.session.terminalWrite({ sessionId: sessionId as never, terminalId, data })
    },
    resize: (sessionId, terminalId, cols, rows) => {
      void ctx.remote.session.terminalResize({ sessionId: sessionId as never, terminalId, cols, rows })
    },
    close: (sessionId, terminalId) => {
      void ctx.remote.session.terminalClose({ sessionId: sessionId as never, terminalId })
    },
    scheme,
    onScheme: listener => ctx.on('theme/change', () => { listener(scheme()) }),
  }
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: TERMINAL_ID, locale: NS, inject: () => terminal },
    TerminalBody,
  )), 'ui-sidebar-terminal: terminal tab body')

  const jobOutput: JobOutputBodyInjected = {
    read: async (sessionId, jobId) => {
      const result = await ctx.remote.session.jobOutput({ sessionId: sessionId as never, jobId: jobId as never })
      return result.ok ? result.value : { error: failureMessage(result) }
    },
    stop: async (sessionId, jobId) => {
      const result = await ctx.remote.session.jobKill({ sessionId: sessionId as never, jobId: jobId as never })
      return result.ok ? undefined : failureMessage(result)
    },
  }
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: JOB_OUTPUT_ID, locale: NS, inject: () => jobOutput },
    JobOutputBody,
  )), 'ui-sidebar-terminal: job-output tab body')

  const row: TerminalOverviewRowInjected = {
    open: (sessionId) => { ctx.sidebarRight.openTabIn(sessionId as never, TERMINAL_KIND) },
  }
  ctx.effect(() => ctx.slots.inject('sidebar.right.overview.nav', () => ctx.slots.register({
    name: 'sidebar.right.overview.nav', id: 'terminal', order: 30, locale: NS, inject: () => row,
  }, TerminalOverviewRow)), 'ui-sidebar-terminal: overview row')

  ctx.effect(() => ctx.slots.inject('sidebar.right.overview.below', () => ctx.slots.register({
    name: 'sidebar.right.overview.below', id: 'terminal-dynamics', order: 10, locale: NS, inject: () => terminal,
  }, TerminalDynamics)), 'ui-sidebar-terminal: terminal-dynamics')
}
