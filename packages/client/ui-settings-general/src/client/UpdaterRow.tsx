/** General Settings row for TraceAgent automatic updates and manual incremental update triggers. */
import { useCallback, useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { OPEN_UPDATE_ISLAND_EVENT, type ReleaseNotesPayload } from './UpdateIsland.tsx'
import css from './UpdaterRow.module.css'

/** Full Settings-row props for the updater row. */
export type UpdaterRowProps = PropsRuntime<'settings.general.item'> & PropsLocale<'settings'>

interface UpdaterCheckPayload {
  available?: boolean
  currentSha?: string | null
  currentVersion?: string | null
  localUpdateFile?: string | null
  remote?: { commitShort?: string; shortSha?: string; updateFile?: string; updateVersion?: string; version?: string } | null
  changedPackages?: string[]
  /** Release download in progress; `null` when none is. */
  progress?: { percent: number; transferred: number; total: number } | null
  error?: string
}

interface UpdaterResponsePayload {
  autoUpdate?: boolean
  currentRelease?: ReleaseNotesPayload | null
  check?: UpdaterCheckPayload | null
  apply?: { updated?: boolean; message?: string; releaseNotes?: ReleaseNotesPayload | null }
  error?: string
}

/** Write a version the way npm and the release file name it, with one leading prefix: `0.1.9` becomes `v0.1.9`. */
function versionLabel(prefix: string, version: string): string {
  return `${prefix}${version.replace(/^v/i, '')}`
}

/**
 * Render the General Settings row for auto-update preferences and manual update checks.
 *
 * @param props - Composed Settings slot props.
 * @returns The updater preference row.
 */
export function UpdaterRow({ t }: UpdaterRowProps) {
  const [autoUpdate, setAutoUpdate] = useState(true)
  const [busy, setBusy] = useState<'idle' | 'checking' | 'updating'>('idle')
  const [check, setCheck] = useState<UpdaterCheckPayload | null>(null)
  const [currentRelease, setCurrentRelease] = useState<ReleaseNotesPayload | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const downloading = check?.progress != null
  const polling = downloading || busy === 'updating'

  // While a release downloads, ask the host where it stands once a second.
  useEffect(() => {
    if (!polling) return undefined
    let active = true
    const timer = setInterval(() => {
      void fetch('/_ta/updater', { headers: { accept: 'application/json' } })
        .then(async res => (res.ok ? ((await res.json()) as UpdaterResponsePayload) : null))
        .then((payload) => {
          if (active && payload?.check) setCheck(payload.check)
        })
        .catch(() => {
          // The host is restarting into the update: the next poll or the new page takes over.
        })
    }, 1000)
    return () => { active = false; clearInterval(timer) }
  }, [polling])

  const syncFromPayload = useCallback((payload: UpdaterResponsePayload) => {
    if (typeof payload.autoUpdate === 'boolean') {
      setAutoUpdate(payload.autoUpdate)
    }
    if (payload.currentRelease !== undefined) {
      setCurrentRelease(payload.currentRelease)
    }
    if (payload.check !== undefined) {
      setCheck(payload.check)
    }
    if (payload.apply?.message) {
      setMessage(payload.apply.message)
    }
    if (payload.apply?.updated && payload.apply.releaseNotes) {
      window.dispatchEvent(new CustomEvent(OPEN_UPDATE_ISLAND_EVENT, { detail: payload.apply.releaseNotes }))
    }
  }, [])

  useEffect(() => {
    let active = true
    void fetch('/_ta/updater', { headers: { accept: 'application/json' } })
      .then(async res => (res.ok ? ((await res.json()) as UpdaterResponsePayload) : null))
      .then((payload) => {
        if (active && payload) syncFromPayload(payload)
      })
      .catch(() => {
        // Host without /_ta/updater (e.g. isolated unit harness) keeps default UI state.
      })
    return () => { active = false }
  }, [syncFromPayload])

  const handleToggleAutoUpdate = useCallback(async () => {
    const nextValue = !autoUpdate
    setAutoUpdate(nextValue)
    try {
      const res = await fetch('/_ta/updater', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'setAutoUpdate', autoUpdate: nextValue }),
      })
      if (res.ok) {
        syncFromPayload((await res.json()) as UpdaterResponsePayload)
      } else {
        // The host did not save the preference: show what is actually stored.
        setAutoUpdate(!nextValue)
      }
    } catch {
      setAutoUpdate(!nextValue)
    }
  }, [autoUpdate, syncFromPayload])

  const handleCheckOrUpdate = useCallback(async () => {
    const isApply = Boolean(check?.available)
    setBusy(isApply ? 'updating' : 'checking')
    setMessage(null)
    try {
      const res = await fetch('/_ta/updater', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: isApply ? 'apply' : 'check' }),
      })
      const payload = await res.json().catch(() => null) as UpdaterResponsePayload | null
      if (res.ok && payload !== null) {
        syncFromPayload(payload)
        if (isApply && payload.apply?.updated && !payload.apply.message) {
          setMessage(t('updater.updated'))
        }
      } else {
        if (payload !== null) syncFromPayload(payload)
        setMessage(payload?.apply?.message ?? t(isApply ? 'updater.applyFailed' : 'updater.error'))
      }
    } catch {
      setMessage(t('updater.error'))
    } finally {
      setBusy('idle')
    }
  }, [check?.available, syncFromPayload, t])

  const progressText = (() => {
    const progress = check?.progress
    if (progress == null) return null
    const megabytes = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
    const done = megabytes.format(progress.transferred / 1e6)
    const total = megabytes.format(progress.total / 1e6)
    return `${t('updater.downloading')} ${Math.floor(progress.percent)}% · ${done} / ${total} ${t('updater.megabytes')}`
  })()

  const statusText = (() => {
    if (message) return message
    if (progressText) return progressText
    if (check?.error) return t('updater.error')
    if (check?.available) {
      const next = check.remote?.updateVersion || check.remote?.version
      const sha = (check.remote?.commitShort ?? check.remote?.shortSha)
        ? ` (${check.remote.commitShort ?? check.remote.shortSha})`
        : ''
      return `${t('updater.available')}${next ? ` · ${versionLabel(t('updater.versionPrefix'), next)}` : ''}${sha}`
    }
    if (check?.currentSha) {
      return `${t('updater.upToDate')} (${check.currentSha.slice(0, 7)})`
    }
    return null
  })()

  const actionLabel = (() => {
    if (busy === 'updating') return t('updater.updating')
    if (busy === 'checking') return t('updater.checking')
    return check?.available ? t('updater.updateNow') : t('updater.check')
  })()

  return (
    <div className={css.row} data-testid="settings-updater-row">
      <div className={css.rowText}>
        <div className={css.title}>{t('updater.title')}</div>
        <div className={css.desc}>{t('updater.description')}</div>
        {check?.currentVersion
          ? (
            <div className={css.version} data-testid="settings-updater-version">
              {t('updater.currentVersion')} {versionLabel(t('updater.versionPrefix'), check.currentVersion)}
            </div>
          )
          : null}
        {statusText ? <div className={css.status}>{statusText}</div> : null}
        {check?.progress != null
          ? (
            <progress
              className={css.progress}
              max={100}
              value={check.progress.percent}
              aria-label={t('updater.downloading')}
              data-testid="settings-updater-progress"
            />
          )
          : null}
      </div>
      <div className={css.actions}>
        {currentRelease ? (
          <button
            type="button"
            className={css.button}
            disabled={busy !== 'idle'}
            onClick={() => {
              window.dispatchEvent(new CustomEvent(OPEN_UPDATE_ISLAND_EVENT, { detail: currentRelease }))
            }}
          >
            {t('updater.viewNotes')}
          </button>
        ) : null}
        <button
          type="button"
          className={css.toggle}
          aria-pressed={autoUpdate}
          disabled={busy !== 'idle'}
          onClick={() => { void handleToggleAutoUpdate() }}
        >
          <span className={css.toggleDot} aria-hidden="true" />
          <span>{t('updater.autoUpdate')}</span>
        </button>
        <button
          type="button"
          className={check?.available ? `${css.button} ${css.buttonPrimary}` : css.button}
          disabled={busy !== 'idle'}
          onClick={() => { void handleCheckOrUpdate() }}
        >
          {actionLabel}
        </button>
      </div>
    </div>
  )
}
