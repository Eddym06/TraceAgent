/** Floating Update Island displaying `UPDATE*.md` release notes after an update. */
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { IconCloseOutline16, Portal } from '@eddym06/traceagent-client-ui-primitives'
import type { SettingsKey } from './locales.ts'
import css from './UpdateIsland.module.css'

/** Release notes payload rendered inside {@link UpdateIsland}. */
export interface ReleaseNotesPayload {
  file: string
  version: string
  markdown: string
  updatedAt?: string
}

/** Custom browser event name to open {@link UpdateIsland} on demand. */
export const OPEN_UPDATE_ISLAND_EVENT = 'ta:open-update-island'

const EXIT_ANIMATION_MS = 200

/** Result of a `POST /_ta/updater` `apply` call, as far as the island reads it. */
interface ApplyResponsePayload {
  apply?: { updated?: boolean; message?: string } | null
}

/**
 * Ask the host to apply the pending update.
 *
 * The host answers `200` even when the update did not apply (a dirty worktree, a failed
 * rebuild), so success is `apply.updated`, never the status code alone.
 *
 * @returns `{ updated: true }` when the window may reload, otherwise the host's reason.
 */
export async function requestUpdateApply(): Promise<{ updated: boolean; message?: string }> {
  try {
    const res = await fetch('/_ta/updater', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'apply' }),
    })
    const payload = await res.json().catch(() => null) as ApplyResponsePayload | null
    if (res.ok && payload?.apply?.updated === true) return { updated: true }
    const message = payload?.apply?.message
    return message === undefined ? { updated: false } : { updated: false, message }
  } catch {
    return { updated: false }
  }
}

function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
  return parts.map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return <code key={index} className={css.inlineCode}>{part.slice(1, -1)}</code>
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>
    }
    return <Fragment key={index}>{part}</Fragment>
  })
}

function renderMarkdownBlocks(markdown: string, emptyFallback: string): ReactNode {
  const trimmed = markdown.trim()
  if (!trimmed) {
    return <p className={css.paragraph}>{emptyFallback}</p>
  }

  const lines = trimmed.split(/\r?\n/)
  const blocks: ReactNode[] = []
  let listItems: string[] = []
  let keyCounter = 0

  const flushList = () => {
    if (listItems.length === 0) return
    const items = listItems
    listItems = []
    blocks.push(
      <ul key={`list-${keyCounter++}`} className={css.list}>
        {items.map((item, idx) => <li key={idx}>{renderInline(item)}</li>)}
      </ul>,
    )
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) {
      flushList()
      continue
    }
    if (/^[-*]\s+/.test(line)) {
      listItems.push(line.replace(/^[-*]\s+/, ''))
      continue
    }
    flushList()
    if (line.startsWith('### ')) {
      blocks.push(<h4 key={`h-${keyCounter++}`} className={css.h2}>{renderInline(line.slice(4))}</h4>)
    } else if (line.startsWith('## ')) {
      blocks.push(<h3 key={`h-${keyCounter++}`} className={css.h2}>{renderInline(line.slice(3))}</h3>)
    } else if (line.startsWith('# ')) {
      blocks.push(<h3 key={`h-${keyCounter++}`} className={css.h1}>{renderInline(line.slice(2))}</h3>)
    } else {
      blocks.push(<p key={`p-${keyCounter++}`} className={css.paragraph}>{renderInline(line)}</p>)
    }
  }
  flushList()
  return blocks
}

/**
 * Render the floating Update Island when pending release notes exist or when
 * opened manually from Settings.
 *
 * @param props - Localized translator function `t`.
 * @returns Portal-mounted island dialog, or `null` when hidden.
 */
export function UpdateIsland({ t }: { t: (key: SettingsKey) => string }): ReactNode {
  const [notes, setNotes] = useState<ReleaseNotesPayload | null>(null)
  const [closing, setClosing] = useState(false)
  const [updateAvailable, setUpdateAvailable] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [hasSessionCorner, setHasSessionCorner] = useState(false)
  const [applyFailure, setApplyFailure] = useState<string | null>(null)
  // Notes the user already closed stay closed even if a poll answers before the host
  // has persisted the dismissal (or the dismissal request failed).
  const dismissed = useRef(new Set<string>())
  const closeTimer = useRef<number | undefined>(undefined)
  const closeButton = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    let active = true
    const syncUpdater = () => {
      void fetch('/_ta/updater', { headers: { accept: 'application/json' } })
        .then(async res =>
          res.ok
            ? ((await res.json()) as {
              pendingReleaseNotes?: ReleaseNotesPayload | null
              check?: { available?: boolean } | null
            })
            : null,
        )
        .then((payload) => {
          if (!active || !payload) return
          if (payload.pendingReleaseNotes && !dismissed.current.has(payload.pendingReleaseNotes.file)) {
            setClosing(false)
            setNotes(payload.pendingReleaseNotes)
          }
          setUpdateAvailable(Boolean(payload.check?.available))
        })
        .catch(() => {
          // Isolated test environments without /_ta/updater keep the island hidden.
        })
    }
    syncUpdater()
    const poll = window.setInterval(syncUpdater, 60_000)

    const onOpen = (event: Event) => {
      const custom = event as CustomEvent<ReleaseNotesPayload | undefined>
      if (custom.detail) {
        // Opening on demand (Settings > Release notes) always shows the notes again.
        dismissed.current.delete(custom.detail.file)
        setClosing(false)
        setNotes(custom.detail)
      }
    }
    window.addEventListener(OPEN_UPDATE_ISLAND_EVENT, onOpen)
    return () => {
      active = false
      window.clearInterval(poll)
      window.removeEventListener(OPEN_UPDATE_ISLAND_EVENT, onOpen)
      window.clearTimeout(closeTimer.current)
    }
  }, [])

  useEffect(() => {
    if (!updateAvailable || typeof MutationObserver === 'undefined') {
      setHasSessionCorner(false)
      return
    }
    const checkCorner = () => {
      setHasSessionCorner(document.querySelector('[data-sidebar-right-expand]') !== null)
    }
    checkCorner()
    // Streaming a reply mutates the DOM many times a frame; query once per frame at most.
    let frame: number | undefined
    const observer = new MutationObserver(() => {
      if (frame !== undefined) return
      frame = window.requestAnimationFrame(() => {
        frame = undefined
        checkCorner()
      })
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      if (frame !== undefined) window.cancelAnimationFrame(frame)
    }
  }, [updateAvailable])

  const handleRestartToUpdate = useCallback(() => {
    if (updating) return
    setUpdating(true)
    setApplyFailure(null)
    void requestUpdateApply().then((result) => {
      if (result.updated) {
        window.location.reload()
        return
      }
      setApplyFailure(result.message ?? t('updater.applyFailed'))
      setUpdating(false)
    })
  }, [updating, t])

  const handleClose = useCallback(() => {
    if (closing) return
    if (notes) dismissed.current.add(notes.file)
    setClosing(true)
    void fetch('/_ta/updater', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'dismissNotes' }),
    }).catch(() => {
      // Best-effort dismissal persistence.
    })
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => {
      setNotes(null)
      setClosing(false)
    }, EXIT_ANIMATION_MS)
  }, [closing, notes])

  useEffect(() => {
    if (!notes) return
    const appRoot = document.getElementById('root')
    const previous = appRoot?.inert ?? false
    // The rest of the app turns inert, so focus left there would be stranded: move it into
    // the dialog and give it back when the notes close.
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (appRoot !== null) appRoot.inert = true
    closeButton.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        handleClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      if (appRoot !== null) appRoot.inert = previous
      window.removeEventListener('keydown', onKeyDown)
      if (returnFocus?.isConnected === true) returnFocus.focus()
    }
  }, [notes, handleClose])

  if (!notes) {
    if (!updateAvailable || hasSessionCorner) return null
    return (
      <Portal>
        <button
          type="button"
          className={css.floatingUpdateBtn}
          disabled={updating}
          title={applyFailure ?? undefined}
          data-failed={applyFailure === null ? undefined : 'true'}
          data-testid="new-session-restart-to-update-btn"
          onClick={handleRestartToUpdate}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M13.5 8a5.5 5.5 0 1 1-1.4-3.66M13.5 2.5v2.75h-2.75"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>
            {updating
              ? t('updater.restarting')
              : applyFailure === null ? t('updater.restartToUpdate') : t('updater.applyFailed')}
          </span>
        </button>
      </Portal>
    )
  }

  const versionBadge = notes.version ? `v${notes.version}` : t('updater.island.badge')
  const footerText = t('updater.island.badge')

  return (
    <Portal>
      <div className={css.anchor} data-closing={closing ? 'true' : undefined}>
        <section
          className={css.island}
          data-closing={closing ? 'true' : undefined}
          data-testid="update-island"
          role="dialog"
          aria-modal="true"
          aria-label={t('updater.island.title')}
        >
          <header className={css.header}>
            <div className={css.headerMeta}>
              <span className={css.pulse} aria-hidden="true" />
              <span className={css.badge}>{versionBadge}</span>
              <h2 className={css.title}>{t('updater.island.title')}</h2>
            </div>
            <button
              ref={closeButton}
              type="button"
              className={css.closeBtn}
              aria-label={t('updater.island.close')}
              onClick={handleClose}
            >
              <IconCloseOutline16 size={14} />
            </button>
          </header>

          <div className={css.body}>
            {renderMarkdownBlocks(notes.markdown, t('updater.island.empty'))}
          </div>

          <footer className={css.footer}>
            <span className={css.fileLabel}>{footerText}</span>
            <button
              type="button"
              className={css.exitBtn}
              onClick={handleClose}
            >
              {t('updater.island.exit')}
            </button>
          </footer>
        </section>
      </div>
    </Portal>
  )
}
