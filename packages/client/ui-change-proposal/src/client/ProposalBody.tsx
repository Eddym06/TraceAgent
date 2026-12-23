/**
 * The Proposal tab: the user's own app Before and After one proposal, a sentence on what changes, and the decision.
 * The pictures take the room; Apply is the only primary action; everything else is quieter than those two.
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import type {} from '@eddym06/traceagent-change-proposals/client'
import type { ProposalInfo, ProposalList, ProposalSide, ProposalViewName } from '@eddym06/traceagent-change-proposals/types'
import { IconCheckOutline14, IconDeviceMobileOutline16, IconFollowsystemOutline16, useMobilePresentation } from '@eddym06/traceagent-client-ui-primitives'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { ProposalActions } from './contract.ts'
import { stateKey } from './contract.ts'
import { Decision } from './Decision.tsx'
import { ExactChanges } from './ExactChanges.tsx'
import type { NS } from './locales.ts'
import { Pictures } from './Pictures.tsx'
import { SegmentedChoice } from './SegmentedChoice.tsx'
import css from './ProposalBody.module.css'

export type ProposalBodyProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<typeof NS> & ProposalActions

const STEPS = ['copying', 'starting', 'capturing'] as const

/** The proposal to show: the one picked here, else the one the tab was opened for, else the newest still open. */
function pick(proposals: ProposalList, wanted: string | undefined): ProposalInfo | undefined {
  return proposals.find(({ id }) => id === wanted)
    ?? proposals.findLast(({ state }) => state !== 'discarded')
    ?? proposals.at(-1)
}

/** The steps of an unfinished comparison. */
function Waiting({ proposal, t }: { readonly proposal: ProposalInfo; readonly t: ProposalBodyProps['t'] }): ReactNode {
  const current = STEPS.findIndex(step => step === proposal.stage)
  return (
    <div className={css.message}>
      <h2 className={css.heading}>{t('waiting.title')}</h2>
      <ol className={css.steps}>
        {STEPS.map((step, index) => {
          const progress = index < current ? 'done' : index === current ? 'active' : 'pending'
          return (
            <li key={step} className={css.step} data-progress={progress} aria-current={progress === 'active' ? 'step' : undefined}>
              <span className={css.mark} aria-hidden>{progress === 'done' ? <IconCheckOutline14 size={12} /> : null}</span>
              {t(`step.${step}`)}
              <span className={css.hidden}>{` (${t(`step.${progress}`)})`}</span>
            </li>
          )
        })}
      </ol>
      <p>{t('waiting.note')}</p>
    </div>
  )
}

/** Why there is nothing to compare, with the last lines the app printed. */
function Failed({ proposal, t }: { readonly proposal: ProposalInfo; readonly t: ProposalBodyProps['t'] }): ReactNode {
  const { failure } = proposal
  const title = failure?.code === 'start' && failure.side === 'after' ? 'failed.start.after' as const : `failed.${failure?.code ?? 'interrupted'}` as const
  return (
    <div className={css.message}>
      <h2 className={css.heading}>{t(title)}</h2>
      <p>{t('failed.text')}</p>
      {failure === undefined || failure.detail === '' ? null : <pre className={css.detail}>{failure.detail}</pre>}
    </div>
  )
}

/** One proposal with its pictures and its decision; mounted anew for each proposal. */
function Proposal({ proposal, sessionId, t, ...actions }: ProposalActions & {
  readonly proposal: ProposalInfo
  readonly sessionId: string
  readonly t: ProposalBodyProps['t']
}): ReactNode {
  const phone = useMobilePresentation()
  const [side, setSide] = useState<ProposalSide>('after')
  const [screen, setScreen] = useState<ProposalViewName>(phone ? 'mobile' : 'desktop')
  const view = proposal.views.find(({ name }) => name === screen)
  const waiting = proposal.state === 'preparing' || proposal.state === 'building'
  return (
    <>
      {view === undefined ? null : (
        <div className={css.bar}>
          <SegmentedChoice
            label={t('side.label')}
            value={side}
            options={[{ value: 'before', label: t('side.before') }, { value: 'after', label: t('side.after') }]}
            onChange={setSide}
          />
          <span className={css.spacer} />
          <SegmentedChoice
            label={t('screen.label')}
            value={screen}
            options={[
              { value: 'desktop', label: t('screen.desktop'), icon: <IconFollowsystemOutline16 size={14} /> },
              { value: 'mobile', label: t('screen.mobile'), icon: <IconDeviceMobileOutline16 size={14} /> },
            ]}
            onChange={setScreen}
          />
        </div>
      )}
      {view !== undefined
        ? (
          <Pictures
            key={view.name}
            load={wanted => actions.capture(sessionId, proposal.id, wanted, view.name)}
            page={proposal.page}
            view={view}
            side={side}
            onSide={setSide}
            t={t}
          />
        )
        : waiting
          ? <Waiting proposal={proposal} t={t} />
          : proposal.state === 'failed'
            ? <Failed proposal={proposal} t={t} />
            : <div className={css.message}><p>{t('done.discarded')}</p></div>}
      <div className={css.foot}>
        <p className={css.summary}>{proposal.summary}</p>
        {view?.changed === 0 ? <p className={css.note}>{t('same')}</p> : null}
        {proposal.realData ? <p className={css.note}>{t('realData')}</p> : null}
        <Decision proposal={proposal} sessionId={sessionId} t={t} {...actions} />
        {waiting || proposal.state === 'discarded' ? null : <ExactChanges load={() => actions.files(sessionId, proposal.id)} t={t} />}
      </div>
    </>
  )
}

/**
 * The tab's body.
 * @param props - the session's proposals, the tab's navigation, and the calls the view makes.
 * @returns the comparison, or a line that says what will appear here.
 */
export function ProposalBody({
  useProjection, useTabInfo, sessionId, t, apply, undo, discard, capture, files, send,
}: ProposalBodyProps): ReactNode {
  const proposals = useProjection('changeProposals') ?? []
  const { tab: { navigation } } = useTabInfo()
  const [picked, setPicked] = useState<{ readonly revision: number; readonly id: string } | undefined>(undefined)
  const asked = navigation.params !== undefined && 'proposal' in navigation.params ? navigation.params.proposal : undefined
  // Being sent here again, for a newer proposal, outranks an earlier choice in the list.
  const proposal = pick(proposals, picked?.revision === navigation.revision ? picked.id : asked)
  if (proposal === undefined) return <div className={css.root}><div className={css.message}><p>{t('empty')}</p></div></div>
  const listed = proposals.filter(known => known === proposal || known.state !== 'discarded')
  return (
    <section className={css.root} data-proposal={proposal.id} data-state={proposal.state}>
      <header className={css.header}>
        {listed.length < 2
          ? <h1 className={css.title}>{proposal.title}</h1>
          : (
            <select
              className={css.versions}
              aria-label={t('choose')}
              value={proposal.id}
              onChange={(event) => { setPicked({ revision: navigation.revision, id: event.target.value }) }}
            >
              {listed.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
            </select>
          )}
        <span className={css.state} role="status">{t(stateKey(proposal))}</span>
      </header>
      <Proposal
        key={`${sessionId} ${proposal.id}`}
        proposal={proposal}
        sessionId={sessionId}
        t={t}
        apply={apply}
        undo={undo}
        discard={discard}
        capture={capture}
        files={files}
        send={send}
      />
    </section>
  )
}
