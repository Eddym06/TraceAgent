/**
 * Change proposals, browser half: the `change-proposal` tab of the right Sidebar, where the user compares their app
 * Before and After and decides, and the two ways there: the `preview_change` tool row and the line above the composer.
 * Export discipline: packages/client/AGENTS.md.
 */
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-api-session-controller/client'
import type {} from '@eddym06/traceagent-client-locale/client'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type {} from '@eddym06/traceagent-client-ui-tool/client'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { ProposalActions, ProposalOpener } from './contract.ts'
import { PROPOSAL_ID, PROPOSAL_KIND, proposalDefinition } from './definition.ts'
import { en, es, NS } from './locales.ts'
import { ProposalBody } from './ProposalBody.tsx'
import { ProposalDock } from './ProposalDock.tsx'
import { ProposalRow } from './ProposalRow.tsx'

export type { ProposalActions, ProposalOpener } from './contract.ts'
export type { ProposalTabParams } from './definition.ts'
export type { ChangeProposalKey } from './locales.ts'
export type { ProposalBodyProps } from './ProposalBody.tsx'
export type { ProposalDockProps } from './ProposalDock.tsx'
export type { ProposalRowProps } from './ProposalRow.tsx'

/** Services of the tab, of its tool row, and of the calls the view makes. */
export const inject = ['slots', 'locale', 'sessions', 'sidebarRight', 'sidebarRightTabs', 'remote', 'remote.changeProposals']

/** The value of a Remote call, or its reason as an error the view shows. */
async function valueOf<T>(
  call: Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } }>,
): Promise<T> {
  const result = await call
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

/**
 * Register the copy, the tab, the tool row, and the line above the composer.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-change-proposal: dictionaries')
  ctx.effect(() => ctx.sidebarRightTabs.register(proposalDefinition(t)), 'ui-change-proposal: tab type')

  const remote = ctx.remote.changeProposals
  const actions: ProposalActions = {
    async apply(sessionId, id) { await valueOf(remote.apply(sessionId as SessionId, id)) },
    async undo(sessionId, id) { await valueOf(remote.undo(sessionId as SessionId, id)) },
    async discard(sessionId, id) { await valueOf(remote.discard(sessionId as SessionId, id)) },
    capture: (sessionId, id, side, view) => valueOf(remote.capture(sessionId as SessionId, id, side, view)),
    files: (sessionId, id) => valueOf(remote.files(sessionId as SessionId, id)),
    async send(sessionId, text) {
      const conversation = ctx.sessions.scope(sessionId as SessionId)?.get('conversation')
      if (conversation === undefined) throw new Error('this conversation is not open any more')
      await conversation.send(text)
    },
  }
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: PROPOSAL_ID, locale: NS, inject: () => actions,
  }, ProposalBody))

  const opener: ProposalOpener = {
    open: (id) => { ctx.sidebarRight.openTab(PROPOSAL_KIND, { params: { proposal: id } }) },
  }
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview', key: 'preview_change', locale: NS, inject: () => opener,
  }, ProposalRow))
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'change-proposal',
    // Between the form of a stored value (1), which other work waits for, and the goal (3).
    order: 2,
    locale: NS,
    inject: () => opener,
  }, ProposalDock))
}
