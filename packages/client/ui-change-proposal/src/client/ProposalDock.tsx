/**
 * The line above the composer while a proposal waits: what is being prepared or can be compared, and the way there.
 * It stays when the conversation folds the agent's steps away, and it opens the comparison by itself once, when a
 * proposal the user is waiting for becomes ready.
 */
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import type {} from '@eddym06/traceagent-change-proposals/client'
import { Button, IconBrowseOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { ProposalOpener } from './contract.ts'
import { stateKey } from './contract.ts'
import type { NS } from './locales.ts'
import css from './ProposalDock.module.css'

export type ProposalDockProps = PropsRuntime<'conversation.input.dock'> & PropsLocale<typeof NS> & ProposalOpener

/**
 * Show the newest proposal that still needs the user.
 * @param props - the session's proposals and how to open one.
 * @returns the line, or nothing when there is none.
 */
export function ProposalDock({ useProjection, open, t }: ProposalDockProps): ReactNode {
  const proposals = useProjection('changeProposals') ?? []
  const proposal = proposals.findLast(({ state }) => state === 'preparing' || state === 'building' || state === 'ready' || state === 'conflict')
  const awaited = useRef<string | undefined>(undefined)
  const id = proposal?.id
  const ready = proposal?.state === 'ready'
  useEffect(() => {
    if (id === undefined) return
    if (!ready) {
      awaited.current = id
    } else if (awaited.current === id) {
      awaited.current = undefined
      open(id)
    }
  }, [id, ready, open])
  if (proposal === undefined) return null
  return (
    <div className={css.dock} data-proposal-dock={proposal.id}>
      <IconBrowseOutline16 size={14} className={css.icon} />
      <span className={css.words}>
        <span className={css.title}>{proposal.title}</span>
        <span className={css.state} role="status">{t(stateKey(proposal))}</span>
      </span>
      <Button size="sm" variant={ready ? 'primary' : 'outline'} className={css.open} onClick={() => { open(proposal.id) }}>{t('row.open')}</Button>
    </div>
  )
}
