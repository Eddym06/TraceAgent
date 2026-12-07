/** Floating Update Island displaying `UPDATE*.md` release notes after an update. */
import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react'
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
          if (payload.pendingReleaseNotes) {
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
        setClosing(false)
        setNotes(custom.detail)
      }
    }
    window.addEventListener(OPEN_UPDATE_ISLAND_EVENT, onOpen)
    return () => {
      active = false
      window.clearInterval(poll)
      window.removeEventListener(OPEN_UPDATE_ISLAND_EVENT, onOpen)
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
    const observer = new MutationObserver(checkCorner)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [updateAvailable])

  const handleRestartToUpdate = useCallback(() => {
    if (updating) return
    setUpdating(true)
    void fetch('/_ta/updater', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'apply' }),
    })
      .then((res) => {
        if (res.ok) {
          window.location.reload()
          return
        }
        setUpdating(false)
      })
      .catch(() => {
        setUpdating(false)
      })
  }, [updating])

  const handleClose = useCallback(() => {
    if (closing) return
    setClosing(true)
    void fetch('/_ta/updater', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'dismissNotes' }),
    }).catch(() => {
      // Best-effort dismissal persistence.
    })
    window.setTimeout(() => {
      setNotes(null)
      setClosing(false)
    }, EXIT_ANIMATION_MS)
  }, [closing])

  useEffect(() => {
    if (!notes) return
    const appRoot = document.getElementById('root')
    const previous = appRoot?.inert ?? false
    if (appRoot !== null) appRoot.inert = true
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
          data-testid="new-session-restart-to-update-btn"
          onClick={() => { void handleRestartToUpdate() }}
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
          <span>{updating ? t('updater.restarting') : t('updater.restartToUpdate')}</span>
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
