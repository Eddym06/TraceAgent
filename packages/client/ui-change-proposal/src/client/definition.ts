/** What the `change-proposal` tab type of the right Sidebar is: a page, opened by the tool row. */
import type { TranslateNS } from '@eddym06/traceagent-client-locale/client'
import type { SidebarRightTabDefinition } from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type { NS } from './locales.ts'

/** The tab kind this package owns. */
export const PROPOSAL_KIND = 'change-proposal'

/** This implementation's identity in the tab system, and the key its body registers under. */
export const PROPOSAL_ID = '@eddym06/traceagent-client-ui-change-proposal'

/** What a tool row asks the tab to show. */
export interface ProposalTabParams {
  readonly proposal: string
}

declare module '@eddym06/traceagent-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    [PROPOSAL_KIND]: ProposalTabParams
  }
}

/**
 * The type's registry definition. It has no guide entry: there is nothing to open before the first proposal.
 * @param t - namespace-bound translate, read fresh on every label call.
 * @returns the definition to register.
 */
export function proposalDefinition(t: TranslateNS<typeof NS>): SidebarRightTabDefinition {
  return { id: PROPOSAL_ID, kind: PROPOSAL_KIND, priority: 'builtin', title: () => t('type.label') }
}
