import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type {
  InterAgentActionResult, InterAgentLinkMember, InterAgentLinkState,
} from '@eddym06/traceagent-api-remotes/client'
import {
  IconCheckOutline16, IconCloseOutline16, IconCopyOutline16, IconLinkOutline16, IconShareOutline16,
  Modal, Pill, Tag, Tooltip, writeClipboard,
} from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './InterAgentAction.module.css'

/** Registration-side Remote face used by the action. */
export interface InterAgentInjected {
  /** Read this platform's side of the link. */
  state: () => Promise<InterAgentLinkState>
  /** Generate the private link and start accepting joins. */
  open: () => Promise<InterAgentActionResult>
  /** Close the link this platform hosts, or leave the one it joined. */
  close: () => Promise<InterAgentActionResult>
  /** Join the link another platform generated. */
  join: (link: string) => Promise<InterAgentActionResult>
}

/** Full component props assembled by the slot renderer. */
export type InterAgentActionProps =
  PropsRuntime<'conversation.input.left'>
  & PropsLocale<'inter-agent'>
  & InjectFace<InterAgentInjected>

type Translate = InterAgentActionProps['t']
type Mode = 'share' | 'join'

const REFRESH_MS = 4000

/** The copyable link line with its copy button. */
function LinkRow({ link, t }: { link: string; t: Translate }): ReactNode {
  const [copied, setCopied] = useState(false)
  const onCopy = (): void => {
    if (copied) return
    void writeClipboard(link).then((ok) => {
      if (!ok) return
      setCopied(true)
      window.setTimeout(() => { setCopied(false) }, 1200)
    })
  }
  return (
    <div className={css.linkRow}>
      <span className={css.linkIcon}><IconLinkOutline16 /></span>
      <code className={css.linkText} title={link}>{link}</code>
      <button type="button" className={css.copy} data-copied={copied || undefined} onClick={onCopy}>
        {copied ? <IconCheckOutline16 size={14} /> : <IconCopyOutline16 size={14} />}
        {copied ? t('copied') : t('copy')}
      </button>
    </div>
  )
}

/** Everyone in the link, with the leader named. */
function Roster({ members, t }: { members: readonly InterAgentLinkMember[]; t: Translate }): ReactNode {
  if (members.length === 0) return null
  return (
    <section className={css.roster} aria-label={t('members')}>
      <h3 className={css.rosterTitle}>{t('members')}</h3>
      <ul className={css.members}>
        {members.map(member => (
          <li key={member.platformId} className={css.member}>
            <span className={css.memberName}>{member.label}</span>
            {member.self ? <Tag tone="quiet">{t('you')}</Tag> : null}
            <Tag tone={member.role === 'leader' ? 'info' : 'neutral'}>
              {member.role === 'leader' ? t('leader') : t('follower')}
            </Tag>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * Composer icon beside the access selector that opens the InterAgent popup:
 * share a private link, or paste one to join another platform.
 * @param props - see {@link InterAgentActionProps}.
 * @returns the trigger and its popup.
 */
export function InterAgentAction({ state, open, close, join, t }: InterAgentActionProps): ReactNode {
  const [shown, setShown] = useState(false)
  const [view, setView] = useState<InterAgentLinkState | null>(null)
  const [failed, setFailed] = useState(false)
  const [mode, setMode] = useState<Mode>('share')
  const [busy, setBusy] = useState(false)
  const [pasted, setPasted] = useState('')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setView(await state())
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [state])

  // The trigger's status dot needs the phase once; the popup keeps it fresh while open.
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!shown) return
    const timer = setInterval(() => { void load() }, REFRESH_MS)
    return () => { clearInterval(timer) }
  }, [shown, load])

  const run = async (action: () => Promise<InterAgentActionResult>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await action()
      if (!result.ok) setError(t('failed', { reason: result.error ?? '' }))
      else await load()
    } catch (failure) {
      setError(t('failed', { reason: failure instanceof Error ? failure.message : String(failure) }))
    } finally {
      setBusy(false)
    }
  }

  const phase = view?.phase ?? 'off'
  const statusLabel = phase === 'hosting' ? t('statusHosting') : phase === 'joined' ? t('statusJoined') : t('statusOff')
  return (
    <>
      <Tooltip label={t('trigger')} side="top" delayMs={500}>
        <button
          type="button"
          className={css.trigger}
          aria-label={t('trigger')}
          data-phase={phase}
          onClick={() => { setShown(true) }}
        >
          <IconShareOutline16 size={14} />
          {phase === 'off' ? null : <span className={css.dot} aria-hidden="true" />}
        </button>
      </Tooltip>
      <Modal headless open={shown} title={t('title')} className={css.dialog ?? ''} onClose={() => { setShown(false) }}>
        <div className={css.card}>
          <span className={css.accent} aria-hidden="true" />
          <header className={css.header}>
            <span className={css.badge}><IconShareOutline16 size={20} /></span>
            <div className={css.headings}>
              <span className={css.status} data-phase={phase}>
                <i className={css.pulse} />
                {statusLabel}
              </span>
              <h2 className={css.title}>{t('title')}</h2>
            </div>
            <button type="button" className={css.close} aria-label={t('close')} onClick={() => { setShown(false) }}>
              <IconCloseOutline16 />
            </button>
          </header>

          {phase === 'off' ? <p className={css.intro}>{t('intro')}</p> : null}
          {phase === 'joined' ? <p className={css.intro}>{t('joinedHint')}</p> : null}
          {failed ? <p className={css.error} role="alert">{t('unavailable')}</p> : null}

          {phase === 'off'
            ? (
              <div className={css.segments} role="group">
                <Pill active={mode === 'share'} onClick={() => { setMode('share'); setError(null) }}>{t('tabShare')}</Pill>
                <Pill active={mode === 'join'} onClick={() => { setMode('join'); setError(null) }}>{t('tabJoin')}</Pill>
              </div>
            )
            : null}

          {phase === 'off' && mode === 'share'
            ? (
              <button type="button" className={css.primary} disabled={busy} onClick={() => { void run(open) }}>
                {busy ? t('generating') : t('generate')}
              </button>
            )
            : null}

          {phase === 'hosting' && view?.link !== undefined
            ? (
              <div className={css.field}>
                <span className={css.label}>{t('linkLabel')}</span>
                <LinkRow link={view.link} t={t} />
                <p className={css.reach} data-reach={view.reach}>
                  {view.reach === 'network' ? t('reachNetwork') : t('reachLocal')}
                </p>
                <button type="button" className={css.ghost} disabled={busy} onClick={() => { void run(close) }}>
                  {t('stopSharing')}
                </button>
              </div>
            )
            : null}

          {phase === 'off' && mode === 'join'
            ? (
              <form
                className={css.field}
                onSubmit={(event) => { event.preventDefault(); void run(() => join(pasted.trim())) }}
              >
                <label className={css.label} htmlFor="inter-agent-join">{t('joinLabel')}</label>
                <div className={css.joinRow}>
                  <input
                    id="inter-agent-join"
                    className={css.input}
                    value={pasted}
                    placeholder={t('joinPlaceholder')}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => { setPasted(event.target.value) }}
                  />
                  <button type="submit" className={css.connect} disabled={busy || pasted.trim() === ''}>
                    {busy ? t('connecting') : t('connect')}
                  </button>
                </div>
              </form>
            )
            : null}

          {phase === 'joined'
            ? (
              <button type="button" className={css.ghost} disabled={busy} onClick={() => { void run(close) }}>
                {t('leave')}
              </button>
            )
            : null}

          {error === null ? null : <p className={css.error} role="alert">{error}</p>}
          <Roster members={view?.members ?? []} t={t} />
        </div>
      </Modal>
    </>
  )
}
