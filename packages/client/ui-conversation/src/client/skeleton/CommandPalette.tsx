import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { WorkspaceId, WorkspaceView } from '@eddym06/traceagent-api-workspace-controller/client'
import type { SessionListState } from '@eddym06/traceagent-api-session-controller/client'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { ConversationSlotProps } from '../contract/slots.ts'
import { GLOBAL_SHORTCUTS } from './global-shortcuts.ts'
import css from './CommandPalette.module.css'

type SelectFn<T> = <R>(selector: (state: T) => R) => R

interface CommandPaletteProps {
  sessionId: string | undefined
  useSessions: SelectFn<SessionListState>
  useWorkspaces: SelectFn<{ readonly items: readonly WorkspaceView[] }>
  selectWorkspace: (workspaceId: WorkspaceId) => Promise<void>
  /** Open an existing Session. */
  openSession: (sessionId: SessionId) => void
  /** Open a blank Session in the current Workspace; absent when the Session belongs to none. */
  onNewSession: (() => void) | undefined
  onClose: () => void
  /** Conversation translator, so the palette reads like the rest of the conversation. */
  t: ConversationSlotProps['t']
}

/** Keyboard shortcut items shown in the palette, from the shell's shortcut table. */
function shortcuts(t: ConversationSlotProps['t']): readonly { readonly keys: string; readonly label: string }[] {
  return GLOBAL_SHORTCUTS.map(shortcut => ({ keys: shortcut.keys, label: t(shortcut.labelKey) }))
}

/**
 * Global command palette overlay. Renders into `document.body` via a portal.
 * Supports workspace switching and a keyboard shortcut reference.
 */
export function CommandPalette({
  sessionId, useSessions, useWorkspaces, selectWorkspace, openSession, onNewSession, onClose, t,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  const sessions = useSessions(s => s)
  const workspaces = useWorkspaces(s => s)

  useEffect(() => { inputRef.current?.focus() }, [])

  // Close on backdrop click is handled in the backdrop handler below.
  // Close on Escape is handled inside the portal.
  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); onClose() }
    }
    window.addEventListener('keydown', handler, { capture: true })
    return () => { window.removeEventListener('keydown', handler, { capture: true }) }
  }, [onClose])

  const q = query.toLowerCase()

  /** Workspace items filtered by query. */
  const filteredWorkspaces = useMemo(() => {
    return workspaces.items.filter((item) => {
      if (q === '') return true
      if (item.title.toLowerCase().includes(q)) return true
      if (item.path.toLowerCase().includes(q)) return true
      return item.sessionIds.some((sid) => {
        const title = sessions.byId[sid]?.displayTitle ?? ''
        return title.toLowerCase().includes(q)
      })
    })
  }, [workspaces.items, sessions.byId, q])

  /** Sessions in the current workspace only. */
  const currentWorkspaceSessions = useMemo(() => {
    const currentWorkspace = workspaces.items.find(item =>
      sessionId !== undefined && item.sessionIds.includes(sessionId as never),
    )
    if (currentWorkspace === undefined) return []
    return currentWorkspace.sessionIds
      .flatMap((sid) => {
        const found = sessions.byId[sid]
        return found === undefined ? [] : [found]
      })
      .filter(s => !s.blank)
      .filter(s => q === '' || s.displayTitle.toLowerCase().includes(q))
      .slice(0, 8)
  }, [workspaces.items, sessions.byId, sessionId, q])

  const filteredShortcuts = useMemo(() => {
    const items = shortcuts(t)
    if (q === '') return items
    return items.filter(s => s.label.toLowerCase().includes(q) || s.keys.toLowerCase().includes(q))
  }, [q, t])

  const newSessionKeys = GLOBAL_SHORTCUTS.find(shortcut => shortcut.handle?.id === 'newSession')?.keys
  const newSessionLabel = t('palette.action.newSession')
  const showNewSession = onNewSession !== undefined && (q === '' || newSessionLabel.toLowerCase().includes(q))
  const hasResults = showNewSession || filteredWorkspaces.length > 0 || currentWorkspaceSessions.length > 0
    || filteredShortcuts.length > 0

  const content = (
    <div
      className={css.backdrop}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
      role="dialog"
      aria-modal
      aria-label={t('palette.aria')}
    >
      <div className={css.panel}>
        <div className={css.searchRow}>
          <span className={css.searchIcon}>⌘</span>
          <input
            ref={inputRef}
            className={css.input}
            type="text"
            placeholder={t('palette.placeholder')}
            value={query}
            onChange={(e) => { setQuery(e.target.value) }}
            aria-label={t('palette.searchAria')}
          />
          <span className={css.kbdHint}>
            <kbd className={css.kbd}>{t('palette.shortcut.escape')}</kbd> {t('palette.closeHint')}
          </span>
        </div>

        <div className={css.results} role="listbox" aria-label={t('palette.aria')}>
          {!hasResults && (
            <div className={css.empty}>{t('palette.noResults', { query })}</div>
          )}

          {showNewSession && (
            <div className={css.section}>
              <div className={css.sectionLabel}>{t('palette.actions')}</div>
              <button
                type="button"
                className={css.item}
                onClick={() => { onNewSession(); onClose() }}
              >
                <span className={css.itemIcon}>+</span>
                <span className={css.itemLabel}>{newSessionLabel}</span>
                <kbd className={css.kbd}>{newSessionKeys}</kbd>
              </button>
            </div>
          )}

          {currentWorkspaceSessions.length > 0 && (
            <div className={css.section}>
              <div className={css.sectionLabel}>{t('palette.sessions')}</div>
              {currentWorkspaceSessions.map(session => (
                <div
                  key={session.id}
                  className={css.item}
                  role="option"
                  aria-selected={session.id === sessionId}
                  tabIndex={0}
                  onClick={() => { openSession(session.id); onClose() }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { openSession(session.id); onClose() } }}
                >
                  <span className={css.dot} data-status={session.running ? 'active' : 'idle'} />
                  <span className={css.itemLabel}>{session.displayTitle}</span>
                  {session.id === sessionId && (
                    <span className={css.itemMeta}>{t('palette.current')}</span>
                  )}
                  {session.running && <span className={css.itemMeta}>{t('palette.running')}</span>}
                </div>
              ))}
            </div>
          )}

          {filteredWorkspaces.length > 0 && (
            <div className={css.section}>
              <div className={css.sectionLabel}>{t('palette.workspaces')}</div>
              {filteredWorkspaces.map((item) => {
                const isCurrentWorkspace = sessionId !== undefined
                  && item.sessionIds.includes(sessionId as never)
                return (
                  <button
                    key={item.workspaceId}
                    type="button"
                    className={css.item}
                    onClick={() => {
                      if (!isCurrentWorkspace) void selectWorkspace(item.workspaceId)
                      onClose()
                    }}
                  >
                    <span className={css.itemIcon}>⬡</span>
                    <span className={css.itemLabel}>{item.title}</span>
                    {isCurrentWorkspace && <span className={css.itemMeta}>{t('palette.current')}</span>}
                    <span className={css.itemMeta}>
                      {t(item.sessionIds.length === 1 ? 'palette.sessionCount.one' : 'palette.sessionCount.other', {
                        count: item.sessionIds.length,
                      })}
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          {filteredShortcuts.length > 0 && (
            <div className={css.section}>
              <div className={css.sectionLabel}>{t('palette.shortcuts')}</div>
              {filteredShortcuts.map(s => (
                <div key={s.label} className={css.item} role="option" tabIndex={-1}>
                  <span className={css.itemLabel}>{s.label}</span>
                  <kbd className={css.kbd}>{s.keys}</kbd>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className={css.footer} aria-hidden="true">
          <span className={css.footerHint}><kbd className={css.kbd}>↑↓</kbd> Navigate</span>
          <span className={css.footerHint}><kbd className={css.kbd}>↵</kbd> Open</span>
          <span className={css.footerHint}><kbd className={css.kbd}>Esc</kbd> Close</span>
        </div>
      </div>
    </div>
  )

  return createPortal(content, document.body)
}
