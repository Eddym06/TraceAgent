/** What the user can do with a proposal in its current state, and what came of it. */
import { useState } from 'react'
import type { FormEvent, KeyboardEvent, ReactNode } from 'react'
import type { ProposalInfo } from '@eddym06/traceagent-change-proposals/types'
import { Button } from '@eddym06/traceagent-client-ui-primitives'
import type { ProposalActions } from './contract.ts'
import type { ProposalBodyProps } from './ProposalBody.tsx'
import css from './Decision.module.css'

type Translate = ProposalBodyProps['t']

/** A line that needs the user's attention before the buttons. */
function Notice({ proposal, t }: { readonly proposal: ProposalInfo; readonly t: Translate }): ReactNode {
  const { state, failure, changedFiles } = proposal
  const files = changedFiles?.join(', ') ?? ''
  if (state === 'stale') {
    return <div className={css.warning} role="alert"><strong>{t('stale.title')}</strong><span>{t('stale.text', { files })}</span></div>
  }
  if (state === 'conflict' && failure?.code === 'interrupted') return <div className={css.warning} role="alert"><span>{t('conflict.interrupted')}</span></div>
  if (failure?.code === 'write') {
    return (
      <div className={css.warning} role="alert">
        <strong>{t('conflict.title')}</strong>
        <span className={css.detail}>{failure.detail}</span>
        {state === 'conflict' ? <span>{t('conflict.text')}</span> : null}
      </div>
    )
  }
  if (state === 'applied') {
    return changedFiles === undefined
      ? <p className={css.done}>{t('done.applied')}</p>
      : <div className={css.warning} role="alert"><span>{t('undo.changed', { files })}</span></div>
  }
  return state === 'undone' ? <p className={css.done}>{t('done.undone')}</p> : null
}

/** The line where the user says what should be different. */
function AdjustForm({ onSend, onClose, t }: {
  readonly onSend: (request: string) => void
  readonly onClose: () => void
  readonly t: Translate
}): ReactNode {
  const [text, setText] = useState('')
  const submit = (event?: FormEvent): void => {
    event?.preventDefault()
    if (text.trim() !== '') onSend(text.trim())
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') onClose()
    else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }
  return (
    <form className={css.adjust} onSubmit={submit}>
      <textarea
        autoFocus
        className={css.field}
        rows={2}
        aria-label={t('adjust.label')}
        placeholder={t('adjust.placeholder')}
        value={text}
        onChange={(event) => { setText(event.target.value) }}
        onKeyDown={onKeyDown}
      />
      <div className={css.buttons}>
        <Button type="submit" size="sm" variant="primary" disabled={text.trim() === ''}>{t('adjust.send')}</Button>
        <Button size="sm" onClick={onClose}>{t('cancel')}</Button>
      </div>
    </form>
  )
}

/**
 * Render the notice and the buttons of a proposal.
 * @param props - the proposal, its session, the translator, and the calls the buttons make.
 * @returns the decision area.
 */
export function Decision({ proposal, sessionId, t, apply, undo, discard, send }: Pick<ProposalActions, 'apply' | 'undo' | 'discard' | 'send'> & {
  readonly proposal: ProposalInfo
  readonly sessionId: string
  readonly t: Translate
}): ReactNode {
  const { id, title, state } = proposal
  const [doing, setDoing] = useState<'apply' | 'undo' | 'discard' | 'send' | undefined>(undefined)
  const busy = doing !== undefined
  const [adjusting, setAdjusting] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const run = (action: NonNullable<typeof doing>, work: Promise<void>): void => {
    setDoing(action)
    setError(undefined)
    work.catch((reason: unknown) => { setError(reason instanceof Error ? reason.message : String(reason)) })
      .finally(() => { setDoing(undefined) })
  }
  const decline = <Button disabled={busy} onClick={() => { run('discard', discard(sessionId, id)) }}>{t('discard')}</Button>
  const ask = (key: 'redo' | 'fix'): ReactNode => (
    <>
      <Button variant="primary" disabled={busy} onClick={() => { run('send', send(sessionId, t(`${key}.message`, { id, title }))) }}>{t(key)}</Button>
      {decline}
    </>
  )
  const buttons = (): ReactNode => {
    switch (state) {
      case 'preparing':
      case 'building':
        return <Button variant="outline" disabled={busy} onClick={() => { run('discard', discard(sessionId, id)) }}>{t('cancel')}</Button>
      case 'applying':
        return <Button variant="primary" disabled>{t('applying')}</Button>
      case 'applied':
        return <Button variant="outline" disabled={busy} onClick={() => { run('undo', undo(sessionId, id)) }}>{t(doing === 'undo' ? 'undoing' : 'undo')}</Button>
      case 'failed':
        return ask('fix')
      case 'stale':
        return ask('redo')
      case 'discarded':
        return null
      default:
        return (
          <>
            <Button variant="primary" disabled={busy} onClick={() => { run('apply', apply(sessionId, id)) }}>{t(doing === 'apply' ? 'applying' : 'apply')}</Button>
            <Button variant="outline" disabled={busy} aria-expanded={adjusting} onClick={() => { setAdjusting(!adjusting) }}>{t('adjust')}</Button>
            {decline}
          </>
        )
    }
  }
  const adjustable = state === 'ready' || state === 'conflict' || state === 'undone'
  return (
    <>
      <Notice proposal={proposal} t={t} />
      {error === undefined ? null : <p className={css.error} role="alert">{t('error', { reason: error })}</p>}
      {adjusting && adjustable
        ? (
          <AdjustForm
            t={t}
            onClose={() => { setAdjusting(false) }}
            onSend={(request) => {
              setAdjusting(false)
              run('send', send(sessionId, t('adjust.message', { id, title, request })))
            }}
          />
        )
        : <div className={css.buttons}>{buttons()}</div>}
    </>
  )
}
