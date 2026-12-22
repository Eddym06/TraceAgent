import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type {
  RemoteAccessState, RemoteActionResult, RemotePairing, RemotePairingResult, RemoteRoute, TailnetActionInput,
} from '@eddym06/traceagent-api-remotes/client'
import {
  IconCloseOutline16, IconDeviceMobileOutline16, IconTrashOutline16, Modal, Tooltip,
} from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { PairingLink } from './PairingLink.tsx'
import { TailnetSteps } from './TailnetSteps.tsx'
import css from './RemoteAccessAction.module.css'

/** Registration-side Remote face used by the action. */
export interface RemoteAccessInjected {
  /** Read the paired devices, the tunnel, and this machine's Tailscale setup. */
  state: () => Promise<RemoteAccessState>
  /** Create one device with its own token on the chosen route. */
  pair: (label: string, via: RemoteRoute) => Promise<RemotePairingResult>
  /** Revoke one device; revoking the last one closes the public and tailnet addresses. */
  revoke: (id: string) => Promise<RemoteActionResult>
  /** Change this machine's Tailscale setup. */
  tailnet: (input: TailnetActionInput) => Promise<RemoteActionResult>
}

/** Full component props assembled by the slot renderer. */
export type RemoteAccessActionProps =
  PropsRuntime<'conversation.input.left'>
  & PropsLocale<'remote-access'>
  & InjectFace<RemoteAccessInjected>

/** Translator of this plugin's dictionary namespace. */
export type Translate = RemoteAccessActionProps['t']

const REFRESH_MS = 3000

/**
 * Composer icon beside the access selector that walks a person from nothing
 * installed to their phone opening this server, and lists the paired devices.
 * @param props - see {@link RemoteAccessActionProps}.
 * @returns the trigger and its popup.
 */
export function RemoteAccessAction({ state, pair, revoke, tailnet, t }: RemoteAccessActionProps): ReactNode {
  const [shown, setShown] = useState(false)
  const [view, setView] = useState<RemoteAccessState | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<RemoteRoute | null>(null)
  const [changing, setChanging] = useState<TailnetActionInput['action'] | null>(null)
  const [label, setLabel] = useState('')
  const [pairing, setPairing] = useState<(RemotePairing & { via: RemoteRoute }) | null>(null)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setView(await state())
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [state])

  // The trigger's dot needs the roster once; the popup refreshes it while open,
  // which is how an install or a sign-in done elsewhere shows up by itself.
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!shown) return
    void load()
    const timer = setInterval(() => { void load() }, REFRESH_MS)
    return () => { clearInterval(timer) }
  }, [shown, load])

  /** Word a refusal in the reader's language; other reasons are shown as reported. */
  const reason = (result: { error: string; code?: string }): string => {
    switch (result.code) {
      case 'pending': return t('refusedPending')
      case 'port-taken': return t('portTaken')
      case 'not-ready': return t('refusedNotReady')
      default: return t('failed', { reason: result.error })
    }
  }

  const thrown = (failure: unknown): string =>
    t('failed', { reason: failure instanceof Error ? failure.message : String(failure) })

  const create = async (via: RemoteRoute): Promise<void> => {
    setBusy(via)
    setError(null)
    try {
      const result = await pair(label.trim(), via)
      if (!result.ok) {
        // A pending approval has its own panel with the page to open.
        if (result.code !== 'pending') setError(reason(result))
      } else {
        setPairing({ ...result.pairing, via })
        setLabel('')
      }
      await load()
    } catch (failure) {
      setError(thrown(failure))
    } finally {
      setBusy(null)
    }
  }

  const act = async (input: TailnetActionInput): Promise<void> => {
    setChanging(input.action)
    setError(null)
    try {
      const result = await tailnet(input)
      if (!result.ok && result.code !== 'pending') setError(reason(result))
      // A link made for one account's address does not open under another.
      if (input.action === 'switch' || input.action === 'sign-in' || input.action === 'sign-out') setPairing(null)
      await load()
    } catch (failure) {
      setError(thrown(failure))
    } finally {
      setChanging(null)
    }
  }

  const revokeDevice = async (id: string): Promise<void> => {
    setRevoking(id)
    setError(null)
    try {
      const result = await revoke(id)
      if (!result.ok) setError(reason(result))
      else {
        // A revoked device's link no longer signs anything in.
        setPairing(current => (current?.device.id === id ? null : current))
        await load()
      }
    } catch (failure) {
      setError(thrown(failure))
    } finally {
      setRevoking(null)
    }
  }

  const devices = view?.devices ?? []
  const tunnel = view?.tunnel ?? { status: 'off' as const }
  const published = view?.tailnet.phase === 'published'
  const paired = devices.length > 0
  const live = paired && (published || tunnel.status === 'on' || view?.reach === 'network')
  const phase = paired ? 'paired' : 'off'

  return (
    <>
      <Tooltip label={t('trigger')} side="top" delayMs={500}>
        <button
          type="button"
          className={css.trigger}
          aria-label={t('trigger')}
          data-phase={phase}
          data-desktop-only=""
          onClick={() => { setShown(true) }}
        >
          <IconDeviceMobileOutline16 size={14} />
          {paired ? <span className={css.dot} aria-hidden="true" /> : null}
        </button>
      </Tooltip>
      <Modal headless open={shown} title={t('title')} className={css.dialog} onClose={() => { setShown(false) }}>
        <div className={css.card}>
          <header className={css.header}>
            <div className={css.headings}>
              <span className={css.status} data-phase={live ? 'paired' : 'off'}>
                <i className={css.pulse} />
                {live ? t('statusPaired') : published ? t('statusPublished') : t('statusOff')}
              </span>
              <h2 className={css.title}>{t('title')}</h2>
            </div>
            <button type="button" className={css.close} aria-label={t('close')} onClick={() => { setShown(false) }}>
              <IconCloseOutline16 />
            </button>
          </header>

          <div className={css.route} data-live={published || undefined} aria-hidden="true">
            <span className={css.node}>{t('nodeComputer')}</span>
            <span className={css.wire}><i /></span>
            <span className={css.node}>{t('nodePhone')}</span>
          </div>
          <p className={css.intro}>{t('intro')}</p>

          {failed ? <p className={css.error} role="alert">{t('unavailable')}</p> : null}
          {view === null
            ? failed ? null : <p className={css.stepText} role="status"><i className={css.spinner} aria-hidden="true" />{t('checking')}</p>
            : (
              <TailnetSteps tailnet={view.tailnet} busy={changing} act={(input) => { void act(input) }} t={t}>
                <form
                  className={css.joinRow}
                  onSubmit={(event) => { event.preventDefault(); void create('tailscale') }}
                >
                  <input
                    className={css.input}
                    value={label}
                    aria-label={t('labelField')}
                    placeholder={t('labelPlaceholder')}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => { setLabel(event.target.value) }}
                  />
                  <button type="submit" className={css.connect} disabled={busy !== null}>
                    {busy === 'tailscale' ? t('generating') : t('generate')}
                  </button>
                </form>
              </TailnetSteps>
            )}

          {error === null ? null : <p className={css.error} role="alert">{error}</p>}
          {pairing === null
            ? null
            : (
              <PairingLink
                link={pairing.url}
                note={pairing.via === 'tunnel' ? t('tunnelHint') : pairing.via === 'tailscale' ? t('tailnetHint') : t('directHint')}
                t={t}
              />
            )}

          {view === null ? null : (
            <details className={css.fallback}>
              <summary>{t('otherWays')}</summary>
              {view.reach === 'network' && !published && tunnel.status !== 'on'
                ? (
                  <div className={css.fallbackRow}>
                    <p className={css.hint}>{t('directText', { url: view.baseUrl })}</p>
                    <button type="button" className={css.ghostLink} disabled={busy !== null} onClick={() => { void create('direct') }}>
                      {t('directCreate')}
                    </button>
                  </div>
                )
                : null}
              <div className={css.fallbackRow}>
                <p className={css.hint}>{view.tunnelAvailable ? t('tunnelText') : t('tunnelUnavailable')}</p>
                {view.tunnelAvailable
                  ? (
                    <button type="button" className={css.ghostLink} disabled={busy !== null} onClick={() => { void create('tunnel') }}>
                      {busy === 'tunnel' ? t('generating') : t('tunnelCreate')}
                    </button>
                  )
                  : null}
              </div>
              {tunnel.status === 'on' && tunnel.url !== undefined
                ? <p className={css.tunnelLine}>{t('tunnelActive', { url: tunnel.url })}</p>
                : null}
              {tunnel.status === 'error'
                ? <p className={css.tunnelLine} data-status="error">{t('tunnelError', { reason: tunnel.error ?? '' })}</p>
                : null}
            </details>
          )}

          <section className={css.roster} aria-label={t('devices')}>
            <div className={css.rosterHeader}>
              <h3 className={css.rosterTitle}>{t('devices')}</h3>
              {devices.length > 0 && <span className={css.rosterCount}>{devices.length}</span>}
            </div>
            {devices.length === 0
              ? <p className={css.emptyRoster}>{t('noDevices')}</p>
              : (
                <ul className={css.members}>
                  {devices.map(device => (
                    <li key={device.id} className={css.member}>
                      <span className={css.memberIcon} aria-hidden="true">
                        <IconDeviceMobileOutline16 size={14} />
                      </span>
                      <div className={css.memberInfo}>
                        <span className={css.memberName}>{device.label}</span>
                        <span className={css.memberDate}>
                          {t('pairedAt', { date: new Date(device.createdAt).toLocaleDateString() })}
                        </span>
                      </div>
                      <button
                        type="button"
                        className={css.ghost}
                        disabled={revoking !== null}
                        onClick={() => { void revokeDevice(device.id) }}
                      >
                        <IconTrashOutline16 size={14} />
                        <span>{revoking === device.id ? t('revoking') : t('revoke')}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
          </section>
        </div>
      </Modal>
    </>
  )
}
