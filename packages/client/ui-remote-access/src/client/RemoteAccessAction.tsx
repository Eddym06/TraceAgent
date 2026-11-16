import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type {
  RemoteAccessState, RemoteActionResult, RemotePairing, RemotePairingResult, RemoteTunnelResult,
} from '@eddym06/traceagent-api-remotes/client'
import {
  IconCheckOutline16, IconCloseOutline16, IconCopyOutline16, IconDeviceMobileOutline16, IconLinkOutline16,
  IconTrashOutline16, Modal, Tooltip, writeClipboard,
} from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { PairingQr } from './PairingQr.tsx'
import css from './RemoteAccessAction.module.css'

/** Registration-side Remote face used by the action. */
export interface RemoteAccessInjected {
  /** Read the paired devices, the address a link would use, and the tunnel. */
  state: () => Promise<RemoteAccessState>
  /** Create one device with its own token. */
  pair: (label: string) => Promise<RemotePairingResult>
  /** Revoke one device. */
  revoke: (id: string) => Promise<RemoteActionResult>
  /** Open the public tunnel this installation can run. */
  startTunnel: () => Promise<RemoteTunnelResult>
  /** Close the public tunnel. */
  stopTunnel: () => Promise<RemoteTunnelResult>
}

/** Full component props assembled by the slot renderer. */
export type RemoteAccessActionProps =
  PropsRuntime<'conversation.input.left'>
  & PropsLocale<'remote-access'>
  & InjectFace<RemoteAccessInjected>

type Translate = RemoteAccessActionProps['t']

const REFRESH_MS = 4000

/** The copyable pairing link with its copy button. */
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

/**
 * Composer icon beside the access selector that pairs a phone or another
 * browser with its own token and lists the devices already paired.
 * @param props - see {@link RemoteAccessActionProps}.
 * @returns the trigger and its popup.
 */
export function RemoteAccessAction({ state, pair, revoke, startTunnel, stopTunnel, t }: RemoteAccessActionProps): ReactNode {
  const [shown, setShown] = useState(false)
  const [view, setView] = useState<RemoteAccessState | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [label, setLabel] = useState('')
  const [pairing, setPairing] = useState<RemotePairing | null>(null)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [tunnelBusy, setTunnelBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setView(await state())
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [state])

  // The trigger's dot needs the roster once; the popup refreshes it while open.
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!shown) return
    void load()
    const timer = setInterval(() => { void load() }, REFRESH_MS)
    return () => { clearInterval(timer) }
  }, [shown, load])

  const create = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await pair(label.trim())
      if (!result.ok) setError(t('failed', { reason: result.error }))
      else {
        setPairing(result.pairing)
        setLabel('')
        await load()
      }
    } catch (failure) {
      setError(t('failed', { reason: failure instanceof Error ? failure.message : String(failure) }))
    } finally {
      setBusy(false)
    }
  }

  const revokeDevice = async (id: string): Promise<void> => {
    setRevoking(id)
    setError(null)
    try {
      const result = await revoke(id)
      if (!result.ok) setError(t('failed', { reason: result.error }))
      else {
        // A revoked device's link no longer signs anything in.
        setPairing(current => (current?.device.id === id ? null : current))
        await load()
      }
    } catch (failure) {
      setError(t('failed', { reason: failure instanceof Error ? failure.message : String(failure) }))
    } finally {
      setRevoking(null)
    }
  }

  const devices = view?.devices ?? []
  const tunnel = view?.tunnel ?? { status: 'off' as const }
  const tunnelOn = tunnel.status === 'on'
  const tunnelAvailable = view?.tunnelAvailable ?? false
  const phase = devices.length > 0 ? 'paired' : 'off'

  const toggleTunnel = async (): Promise<void> => {
    setTunnelBusy(true)
    setError(null)
    try {
      await (tunnelOn ? stopTunnel() : startTunnel())
      // The public address decides the link's origin, so a stale pairing no
      // longer describes the device it would sign in.
      setPairing(null)
      // A refused start is a state the host reports, and `load` renders it in
      // the section's own line rather than as a second message.
      await load()
    } catch (failure) {
      setError(t('tunnelFailed', { reason: failure instanceof Error ? failure.message : String(failure) }))
    } finally {
      setTunnelBusy(false)
    }
  }

  const tunnelLine = tunnelOn
    ? t('tunnelOn')
    : tunnel.status === 'starting'
      ? t('tunnelStarting')
      : tunnel.status === 'error'
        ? t('tunnelFailed', { reason: tunnel.error ?? '' })
        : t('tunnelOff')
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
          <IconDeviceMobileOutline16 size={14} />
          {phase === 'off' ? null : <span className={css.dot} aria-hidden="true" />}
        </button>
      </Tooltip>
      <Modal headless open={shown} title={t('title')} className={css.dialog} onClose={() => { setShown(false) }}>
        <div className={css.card}>
          <span className={css.accent} aria-hidden="true" />
          <header className={css.header}>
            <span className={css.badge}><IconDeviceMobileOutline16 size={20} /></span>
            <div className={css.headings}>
              <span className={css.status} data-phase={phase}>
                <i className={css.pulse} />
                {phase === 'paired' ? t('statusPaired') : t('statusOff')}
              </span>
              <h2 className={css.title}>{t('title')}</h2>
            </div>
            <button type="button" className={css.close} aria-label={t('close')} onClick={() => { setShown(false) }}>
              <IconCloseOutline16 />
            </button>
          </header>

          <p className={css.intro}>{t('intro')}</p>
          <p className={css.reach} data-reach={view?.reach ?? 'local'}>
            {view?.reach === 'network' ? t('reachNetwork') : t('reachLocal')}
          </p>

          <section className={css.tunnel} aria-label={t('tunnelTitle')} data-status={tunnel.status}>
            <div className={css.tunnelHead}>
              <span className={css.tunnelName}>{t('tunnelTitle')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={tunnelOn}
                aria-label={t('tunnelTitle')}
                className={css.switch}
                disabled={!tunnelAvailable || tunnelBusy || tunnel.status === 'starting'}
                onClick={() => { void toggleTunnel() }}
              >
                <span className={css.knob} />
              </button>
            </div>
            <p className={css.tunnelState}>{tunnelLine}</p>
            {tunnel.url === undefined ? null : <LinkRow link={tunnel.url} t={t} />}
            <p className={css.hint}>{tunnelAvailable ? t('tunnelHint') : t('tunnelUnavailable')}</p>
            {tunnelOn ? <p className={css.hint}>{t('tunnelExposed')}</p> : null}
          </section>

          <form
            className={css.field}
            onSubmit={(event) => { event.preventDefault(); void create() }}
          >
            <label className={css.label} htmlFor="remote-access-label">{t('labelField')}</label>
            <div className={css.joinRow}>
              <input
                id="remote-access-label"
                className={css.input}
                value={label}
                placeholder={t('labelPlaceholder')}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => { setLabel(event.target.value) }}
              />
              <button type="submit" className={css.connect} disabled={busy}>
                {busy ? t('generating') : t('generate')}
              </button>
            </div>
          </form>

          {pairing === null
            ? null
            : (
              <div className={css.pairing}>
                <div className={css.field}>
                  <span className={css.label}>{t('linkLabel')}</span>
                  <LinkRow link={pairing.url} t={t} />
                  <p className={css.reach}>{t('linkHint')}</p>
                </div>
                <div className={css.qrFrame}>
                  <PairingQr url={pairing.url} label={t('qrLabel')} />
                </div>
              </div>
            )}

          {failed ? <p className={css.error} role="alert">{t('unavailable')}</p> : null}

          <section className={css.roster} aria-label={t('devices')}>
            <h3 className={css.rosterTitle}>{t('devices')}</h3>
            {devices.length === 0
              ? <p className={css.reach}>{t('noDevices')}</p>
              : (
                <ul className={css.members}>
                  {devices.map(device => (
                    <li key={device.id} className={css.member}>
                      <span className={css.memberName}>{device.label}</span>
                      <span className={css.reach}>
                        {t('pairedAt', { date: new Date(device.createdAt).toLocaleDateString() })}
                      </span>
                      <button
                        type="button"
                        className={css.ghost}
                        disabled={revoking !== null}
                        onClick={() => { void revokeDevice(device.id) }}
                      >
                        <IconTrashOutline16 size={14} />
                        {revoking === device.id ? t('revoking') : t('revoke')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
          </section>

          {error === null ? null : <p className={css.error} role="alert">{error}</p>}
        </div>
      </Modal>
    </>
  )
}
