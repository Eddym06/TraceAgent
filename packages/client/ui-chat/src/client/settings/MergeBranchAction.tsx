/** Reviewed merge from a rewound session branch into its parent workspace view. */
import { useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type {
  SessionMergeApplyRequest, SessionMergePreviewValue, SessionMergeProposalRequest,
  SessionMergeProposalValue,
} from '@eddym06/traceagent-api-session-controller/types'
import css from './MergeBranchAction.module.css'

export interface MergeBranchActionInjected {
  preview: (childSessionId: SessionMergeApplyRequest['childSessionId']) => Promise<SessionMergePreviewValue>
  propose: (request: SessionMergeProposalRequest) => Promise<SessionMergeProposalValue>
  applyMerge: (request: SessionMergeApplyRequest) => Promise<void>
}

export type MergeBranchActionProps = PropsRuntime<'conversation.session.header.actions'>
  & PropsLocale<'chat'> & InjectFace<MergeBranchActionInjected>

export function MergeBranchAction({ sessionId, useSessions, preview, propose, applyMerge, t }: MergeBranchActionProps) {
  const parentSessionId = useSessions((state) => {
    const row = state.byId[sessionId]
    if (row?.parentId === undefined || row.origin === 'subagent') return undefined
    // A conversation that moved to a project folder shares no files with its parent.
    const parent = state.byId[row.parentId]
    return parent !== undefined && parent.cwd !== row.cwd ? undefined : row.parentId
  })
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [data, setData] = useState<SessionMergePreviewValue | null>(null)
  const [context, setContext] = useState('')
  const [suggestions, setSuggestions] = useState<Record<string, string>>({})
  const [approved, setApproved] = useState<Record<string, boolean>>({})
  const [error, setError] = useState('')
  const [complete, setComplete] = useState(false)

  if (parentSessionId === undefined) return null

  const load = async () => {
    setOpen(true)
    setBusy(true)
    setError('')
    setData(null)
    setComplete(false)
    setSuggestions({})
    setApproved({})
    try { setData(await preview(sessionId)) } catch (failure) { setError(String(failure)) } finally { setBusy(false) }
  }
  const askAgent = async () => {
    /* v8 ignore next -- proposal button only renders when preview data exists. */
    if (data === null) return
    setBusy(true)
    setError('')
    try {
      const result = await propose({ childSessionId: sessionId, plan: data.plan, context })
      setSuggestions(Object.fromEntries(result.proposals.map(item => [item.path, item.mergedText])))
      setApproved({})
    } catch (failure) { setError(String(failure)) } finally { setBusy(false) }
  }
  const apply = async () => {
    /* v8 ignore next -- apply button only renders when preview data exists. */
    if (data === null) return
    setBusy(true)
    setError('')
    try {
      await applyMerge({
        childSessionId: sessionId, plan: data.plan,
        approvedConflicts: data.plan.conflicts.map(item => ({ path: item.path, mergedText: suggestions[item.path] ?? '' })),
      })
      setComplete(true)
    } catch (failure) { setError(String(failure)) } finally { setBusy(false) }
  }
  const allApproved = data !== null && data.plan.conflicts.every(item => approved[item.path] === true)

  return <>
    <button type="button" className={css.trigger} onClick={() => { void load() }}>{t('merge.action')}</button>
    {open && <div className={css.overlay} role="presentation">
      <section className={css.dialog} role="dialog" aria-modal="true" aria-label={t('merge.title')}>
        <div className={css.header}>
          <strong>{t('merge.title')}</strong>
          <button type="button" onClick={() => { setOpen(false) }}>{t('merge.close')}</button>
        </div>
        <p>{t('merge.destination', { session: parentSessionId })}</p>
        {busy && <p role="status">{t('merge.working')}</p>}
        {error !== '' && <p role="alert">{t('merge.error', { message: error })}</p>}
        {complete && <p role="status">{t('merge.complete')}</p>}
        {data !== null && !complete && <>
          <p>{t('merge.summary', { changes: data.plan.autoApply.length, conflicts: data.plan.conflicts.length })}</p>
          <div className={css.files}>
            {data.plan.autoApply.map(item => <div key={item.path}>{item.path}</div>)}
            {data.plan.conflicts.map(item => <div className={css.conflict} key={item.path}>
              <strong>{item.path}</strong>
              <span>{t('merge.conflict', { reason: item.reason })}</span>
              <textarea
                aria-label={t('merge.resolution', { path: item.path })}
                value={suggestions[item.path] ?? ''}
                onChange={(event) => {
                  setSuggestions(current => ({ ...current, [item.path]: event.target.value }))
                  setApproved(current => ({ ...current, [item.path]: false }))
                }}
              />
              <label><input type="checkbox" checked={approved[item.path] === true}
                onChange={(event) => { setApproved(current => ({ ...current, [item.path]: event.target.checked })) }} />
              {t('merge.approve')}</label>
            </div>)}
          </div>
          {data.plan.conflicts.length > 0 && <>
            <input value={context} aria-label={t('merge.context')}
              onChange={(event) => { setContext(event.target.value) }} />
            <button type="button" disabled={busy} onClick={() => { void askAgent() }}>{t('merge.propose')}</button>
          </>}
          <button type="button" disabled={busy || !allApproved} onClick={() => { void apply() }}>
            {t('merge.apply')}
          </button>
        </>}
      </section>
    </div>}
  </>
}
