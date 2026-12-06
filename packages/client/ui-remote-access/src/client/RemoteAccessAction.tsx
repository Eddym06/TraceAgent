import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { RemoteAccessState, RemoteActionResult, RemotePairing, RemotePairingResult } from '@eddym06/traceagent-api-remotes/client'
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
  /** Create one device with its own token, opening the public tunnel it needs. */
  pair: (label: string) => Promise<RemotePairingResult>
  /** Revoke one device; revoking the last one closes the tunnel. */
  revoke: (id: string) => Promise<RemoteActionResult>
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
        <span className={css.copyGlyph} aria-hidden="true">
          <span className={css.copyIdle}><IconCopyOutline16 size={14} /></span>
          <span className={css.copyDone}><IconCheckOutline16 size={14} /></span>
        </span>
        <span>{copied ? t('copied') : t('copy')}</span>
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
export function RemoteAccessAction({ state, pair, revoke, t }: RemoteAccessActionProps): ReactNode {
  const [shown, setShown] = useState(false)
  const [view, setView] = useState<RemoteAccessState | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [label, setLabel] = useState('')
  const [pairing, setPairing] = useState<RemotePairing | null>(null)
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
  const tunnelAvailable = view?.tunnelAvailable ?? false
  const phase = devices.length > 0 ? 'paired' : 'off'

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
          {phase === 'off' ? null : <span className={css.dot} aria-hidden="true" />}
        </button>
      </Tooltip>
      <Modal headless open={shown} title={t('title')} className={css.dialog} onClose={() => { setShown(false) }}>
        <div className={css.card}>
          <header className={css.header}>
            <span className={css.badge} data-phase={phase}><IconDeviceMobileOutline16 size={18} /></span>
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

          <div className={css.statusBox} data-reach={view?.reach ?? 'local'}>
            <div className={css.statusRow}>
              <span className={css.reachDot} aria-hidden="true" />
              <p className={css.reach} data-reach={view?.reach ?? 'local'}>
                {view?.reach === 'network' ? t('reachNetwork') : t('reachLocal')}
              </p>
            </div>
            {tunnel.status === 'on' && tunnel.url !== undefined ? (
              <>
                <p className={css.tunnelLine}>{t('tunnelActive', { url: tunnel.url })}</p>
                <p className={css.hint}>{t('tunnelHint')}</p>
              </>
            ) : null}
            {tunnel.status === 'error' ? (
              <p className={css.tunnelLine} data-status="error">{t('tunnelError', { reason: tunnel.error ?? '' })}</p>
            ) : null}
            {tunnelAvailable ? null : <p className={css.hint}>{t('tunnelUnavailable')}</p>}
          </div>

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

          {error === null ? null : <p className={css.error} role="alert">{error}</p>}
        </div>
      </Modal>
    </>
  )
}
