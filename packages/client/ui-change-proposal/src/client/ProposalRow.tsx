/** The `preview_change` tool row: where the proposal stands, step by step while it is prepared, and the way to it. */
import type { ReactNode } from 'react'
import type {} from '@eddym06/traceagent-change-proposals/client'
import { IconBrowseOutline16, StateDot } from '@eddym06/traceagent-client-ui-primitives'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type { PropsLocale } from '@eddym06/traceagent-client-ui-slots'
import type { ToolCallViewProps } from '@eddym06/traceagent-client-ui-tool/client'
import type { ProposalOpener } from './contract.ts'
import { stateKey } from './contract.ts'
import type { NS } from './locales.ts'
import css from './ProposalRow.module.css'

export type ProposalRowProps = ToolCallViewProps & PropsLocale<typeof NS> & ProposalOpener

/** The proposal a finished call made, from the metadata the tool leaves for this row. */
function proposalOf(block: ToolCallViewProps['block']): string | undefined {
  if (!('kind' in block) || block.isError || typeof block.meta !== 'object' || block.meta === null || Array.isArray(block.meta)) return undefined
  const { proposal } = block.meta as Record<string, unknown>
  return typeof proposal === 'string' ? proposal : undefined
}

/**
 * Show one `preview_change` call.
 * @param props - the call, the session's proposals, and how to open one.
 * @returns the row.
 */
export function ProposalRow({ block, useProjection, open, inspect, t }: ProposalRowProps): ReactNode {
  const proposals = useProjection('changeProposals') ?? []
  const settled = 'kind' in block
  const made = proposalOf(block)
  // A session prepares one proposal at a time, so a running call is the last one.
  const last = proposals.at(-1)
  const proposal = settled ? proposals.find(({ id }) => id === made) : last?.stage === undefined ? undefined : last
  const failed = settled && made === undefined
  return (
    <div className={css.row} data-tool="preview_change" data-state={!settled ? 'running' : failed ? 'error' : 'ok'}>
      <span className={css.leading}>{failed ? <StateDot state="error" /> : <IconBrowseOutline16 size={14} />}</span>
      <span className={css.title}>{proposal?.title ?? t('row.title')}</span>
      <span className={css.state} role="status">
        {failed ? t('row.failed') : proposal === undefined ? '' : t(stateKey(proposal))}
      </span>
      <span className={css.spacer} />
      {proposal === undefined
        ? null
        : <button type="button" className={css.open} onClick={() => { open(proposal.id) }}>{t('row.open')}</button>}
      {inspect === undefined ? null : <button type="button" className={css.open} onClick={inspect}>…</button>}
    </div>
  )
}
