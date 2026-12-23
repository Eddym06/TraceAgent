import { useState, type ReactNode } from 'react'
import type { TailnetActionInput, TailnetState } from '@eddym06/traceagent-api-remotes/client'
import { IconCheckOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import css from './RemoteAccessAction.module.css'
import type { Translate } from './RemoteAccessAction.tsx'

/** Public pages the steps send a person to; Tailscale owns all of them. */
const DOWNLOAD_URL = 'https://tailscale.com/download'
const MACHINES_URL = 'https://login.tailscale.com/admin/machines'
const DNS_URL = 'https://login.tailscale.com/admin/dns'

/** What the steps need from the popup. */
export interface TailnetStepsProps {
  readonly tailnet: TailnetState
  /** Change being sent, so its button says so and the others wait. */
  readonly busy: TailnetActionInput['action'] | null
  readonly act: (input: TailnetActionInput) => void
  /** The pairing controls, shown as the last step once this machine can publish. */
  readonly children: ReactNode
  readonly t: Translate
}

type StepStatus = 'done' | 'current' | 'waiting' | 'todo'

function Step({ index, status, title, children }: {
  index: number
  status: StepStatus
  title: string
  children: ReactNode
}): ReactNode {
  return (
    <li className={css.step} data-status={status}>
      <span className={css.marker} aria-hidden="true">
        {status === 'done' ? <IconCheckOutline16 size={12} /> : index}
      </span>
      <div className={css.stepBody}>
        <h3 className={css.stepTitle}>{title}</h3>
        {children}
      </div>
    </li>
  )
}

function Outside({ href, label, primary }: { href: string; label: string; primary?: boolean }): ReactNode {
  return (
    <a className={primary === true ? css.connect : css.ghostLink} href={href} target="_blank" rel="noreferrer">{label}</a>
  )
}

/** The browser page a running command waits for, with a way to give up. */
function Waiting({ pending, busy, act, t }: {
  pending: NonNullable<TailnetState['pending']>
} & Pick<TailnetStepsProps, 'busy' | 'act' | 't'>): ReactNode {
  return (
    <div className={css.waiting} role="status">
      <p className={css.stepText}>
        <i className={css.spinner} aria-hidden="true" />
        {pending.action === 'enable-https' ? t('waitingHttps') : t('waitingSignIn')}
      </p>
      <div className={css.actions}>
        {pending.url === undefined
          ? <span className={css.hint}>{t('waitingLink')}</span>
          : <Outside primary href={pending.url} label={t(pending.action === 'enable-https' ? 'openHttpsPage' : 'openSignInPage')} />}
        <button type="button" className={css.ghost} disabled={busy !== null} onClick={() => { act({ action: 'cancel' }) }}>
          {t('cancel')}
        </button>
      </div>
    </div>
  )
}

/** The signed-in account, and the panel that changes it. */
function Account({ tailnet, busy, act, t }: Omit<TailnetStepsProps, 'children'>): ReactNode {
  const [open, setOpen] = useState(false)
  const others = tailnet.accounts.filter(account => !account.current)
  return (
    <>
      <div className={css.account}>
        <span className={css.avatar} aria-hidden="true">{(tailnet.account?.login ?? '?').slice(0, 1).toUpperCase()}</span>
        <div className={css.memberInfo}>
          <span className={css.memberName}>{tailnet.account?.login}</span>
          <span className={css.memberDate}>{tailnet.device}</span>
        </div>
        <button type="button" className={css.ghostLink} aria-expanded={open} onClick={() => { setOpen(!open) }}>
          {t('changeAccount')}
        </button>
      </div>
      {open && (
        <div className={css.accountPanel}>
          <p className={css.hint}>{t('changeAccountWarning')}</p>
          <AccountChoices accounts={others} busy={busy} t={t} pick={(id) => { setOpen(false); act({ action: 'switch', account: id }) }} />
          <div className={css.actions}>
            <button
              type="button" className={css.ghostLink} disabled={busy !== null}
              onClick={() => { setOpen(false); act({ action: 'sign-in' }) }}
            >
              {t('addAccount')}
            </button>
            <button
              type="button" className={css.ghost} disabled={busy !== null}
              onClick={() => { setOpen(false); act({ action: 'sign-out' }) }}
            >
              {t('signOut')}
            </button>
          </div>
        </div>
      )}
    </>
  )
}

/** One button per other account on this computer, to switch to it. */
function AccountChoices({ accounts, busy, pick, t }: {
  accounts: TailnetState['accounts']
  busy: TailnetStepsProps['busy']
  pick: (id: TailnetState['accounts'][number]['id']) => void
  t: Translate
}): ReactNode {
  return accounts.map(account => (
    <button key={account.id} type="button" className={css.choice} disabled={busy !== null} onClick={() => { pick(account.id) }}>
      <span>{t('useAccount', { account: account.account })}</span>
      <span className={css.memberDate}>{account.tailnet}</span>
    </button>
  ))
}

/** What this machine still needs before it has a tailnet name. */
function Machine(props: Omit<TailnetStepsProps, 'children'>): ReactNode {
  const { tailnet, busy, act, t } = props
  if (tailnet.pending !== undefined && tailnet.pending.action !== 'enable-https') return <Waiting pending={tailnet.pending} busy={busy} act={act} t={t} />
  const button = (action: TailnetActionInput['action'], label: string): ReactNode => (
    <button type="button" className={css.connect} disabled={busy !== null} onClick={() => { act({ action }) }}>
      {busy === action ? t('working') : label}
    </button>
  )
  switch (tailnet.phase) {
    case 'unavailable':
      return <p className={css.stepText}>{t('phaseUnavailable')}</p>
    case 'not-installed':
      return (
        <>
          <p className={css.stepText}>{t('phaseNotInstalled')}</p>
          <div className={css.actions}><Outside primary href={DOWNLOAD_URL} label={t('download')} /></div>
          <p className={css.hint}>{t('autoDetect')}</p>
        </>
      )
    case 'not-running':
      return (
        <>
          <p className={css.stepText}>{t('phaseNotRunning')}</p>
          <p className={css.hint}>{t('autoDetect')}</p>
        </>
      )
    case 'needs-login':
      return (
        <>
          <p className={css.stepText}>{t('phaseNeedsLogin')}</p>
          <div className={css.actions}>{button('sign-in', t('signIn'))}</div>
          <AccountChoices
            accounts={tailnet.accounts.filter(account => !account.current)} busy={busy} t={t}
            pick={(id) => { act({ action: 'switch', account: id }) }}
          />
        </>
      )
    case 'needs-approval':
      return (
        <>
          <p className={css.stepText}>{t('phaseNeedsApproval')}</p>
          <div className={css.actions}><Outside primary href={MACHINES_URL} label={t('openAdmin')} /></div>
        </>
      )
    case 'stopped':
      return (
        <>
          <p className={css.stepText}>{t('phaseStopped')}</p>
          <div className={css.actions}>{button('connect', t('connect'))}</div>
        </>
      )
    case 'starting':
      return <p className={css.stepText}><i className={css.spinner} aria-hidden="true" />{t('phaseStarting')}</p>
    case 'dns-off':
      return (
        <>
          <p className={css.stepText}>{t('phaseDnsOff')}</p>
          <div className={css.actions}><Outside primary href={DNS_URL} label={t('openDns')} /></div>
          <p className={css.hint}>{t('autoDetect')}</p>
        </>
      )
    case 'error':
      return <p className={css.stepText}>{t('phaseError')}</p>
    case 'ready':
    case 'port-taken':
    case 'published':
      return <Account {...props} />
  }
}

/**
 * The guided path from nothing installed to a phone opening this server: this
 * machine, then the phone, then the link. Each step reports what it found.
 * @param props - the current reading, the running change, and the pairing controls.
 * @returns the ordered steps.
 */
export function TailnetSteps(props: TailnetStepsProps): ReactNode {
  const { tailnet, busy, act, children, t } = props
  const connected = tailnet.phase === 'ready' || tailnet.phase === 'published' || tailnet.phase === 'port-taken'
  const phones = tailnet.phones
  const phoneFound = phones.length > 0
  return (
    <ol className={css.steps}>
      <Step index={1} status={connected ? 'done' : 'current'} title={t('stepMachine')}>
        <Machine {...props} />
        {tailnet.error === undefined ? null : <p className={css.error} role="alert">{t('tailscaleSaid', { reason: tailnet.error })}</p>}
      </Step>
      <Step index={2} status={connected ? (phoneFound ? 'done' : 'waiting') : 'todo'} title={t('stepPhone')}>
        {phoneFound
          ? (
            <ul className={css.phones}>
              {phones.map(phone => (
                <li key={`${phone.os}:${phone.name}`} data-online={phone.online || undefined}>
                  <i aria-hidden="true" />
                  <span>{phone.name}</span>
                  <span className={css.memberDate}>{t(phone.online ? 'phoneOnline' : 'phoneOffline')}</span>
                </li>
              ))}
            </ul>
          )
          : connected
            ? (
              <>
                <p className={css.stepText}>{t('phoneInstall', { account: tailnet.account?.login ?? '' })}</p>
                <div className={css.actions}><Outside href={DOWNLOAD_URL} label={t('download')} /></div>
              </>
            )
            : <p className={css.hint}>{t('stepPhoneLater')}</p>}
      </Step>
      <Step index={3} status={connected ? 'current' : 'todo'} title={t('stepOpen')}>
        {!connected ? <p className={css.hint}>{t('stepOpenLater')}</p> : (
          <>
            {tailnet.pending?.action === 'enable-https'
              ? <Waiting pending={tailnet.pending} busy={busy} act={act} t={t} />
              : tailnet.phase === 'port-taken'
                ? (
                  <>
                    <p className={css.stepText}>{t('portTaken')}</p>
                    <div className={css.actions}>
                      <button type="button" className={css.ghostLink} disabled={busy !== null} onClick={() => { act({ action: 'replace' }) }}>
                        {t('replacePort')}
                      </button>
                    </div>
                  </>
                )
                : (
                  <>
                    {tailnet.httpsReady || tailnet.phase === 'published' ? null : <p className={css.hint}>{t('httpsFirstTime')}</p>}
                    {children}
                  </>
                )}
          </>
        )}
      </Step>
    </ol>
  )
}
