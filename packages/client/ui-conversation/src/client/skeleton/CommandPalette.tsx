import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { WorkspaceId, WorkspaceView } from '@eddym06/traceagent-api-workspace-controller/client'
import type { SessionListState } from '@eddym06/traceagent-api-session-controller/client'
import css from './CommandPalette.module.css'

type SelectFn<T> = <R>(selector: (state: T) => R) => R

interface CommandPaletteProps {
  sessionId: string | undefined
  useSessions: SelectFn<SessionListState>
  useWorkspaces: SelectFn<{ readonly items: readonly WorkspaceView[] }>
  selectWorkspace: (workspaceId: WorkspaceId) => Promise<void>
  onClose: () => void
}

/** Static keyboard shortcut items shown in the palette. */
const SHORTCUTS = [
  { keys: 'Ctrl+F', label: 'Search chat history' },
  { keys: 'Ctrl+K', label: 'Open command palette' },
  { keys: 'Ctrl+Enter', label: 'Send message' },
  { keys: 'Esc', label: 'Close overlay / cancel' },
]

/**
 * Global command palette overlay. Renders into `document.body` via a portal.
 * Supports workspace switching and a keyboard shortcut reference.
 */
export function CommandPalette({
  sessionId, useSessions, useWorkspaces, selectWorkspace, onClose,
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
    return () => window.removeEventListener('keydown', handler, { capture: true })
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
    if (q === '') return SHORTCUTS
    return SHORTCUTS.filter(s => s.label.toLowerCase().includes(q) || s.keys.toLowerCase().includes(q))
  }, [q])

  const hasResults = filteredWorkspaces.length > 0 || currentWorkspaceSessions.length > 0 || filteredShortcuts.length > 0

  const content = (
    <div
      className={css.backdrop}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
      role="dialog"
      aria-modal
      aria-label="Command palette"
    >
      <div className={css.panel}>
        <div className={css.searchRow}>
          <span className={css.searchIcon}>⌘</span>
          <input
            ref={inputRef}
            className={css.input}
            type="text"
            placeholder="Search commands, sessions, workspaces…"
            value={query}
            onChange={e => setQuery(e.target.value)}
            aria-label="Search commands"
          />
          <span className={css.kbdHint}><kbd className={css.kbd}>Esc</kbd> to close</span>
        </div>

        <div className={css.results} role="listbox">
          {!hasResults && <div className={css.empty}>No results for "{query}"</div>}

          {currentWorkspaceSessions.length > 0 && (
            <div className={css.section}>
              <div className={css.sectionLabel}>Sessions</div>
              {currentWorkspaceSessions.map(session => (
                <div
                  key={session.id}
                  className={css.item}
                  role="option"
                  aria-selected={session.id === sessionId}
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onClose() }}
                >
                  <span className={css.dot} data-status={session.running ? 'active' : 'idle'} />
                  <span className={css.itemLabel}>{session.displayTitle}</span>
                  {session.id === sessionId && (
                    <span className={css.itemMeta}>current</span>
                  )}
                  {session.running && <span className={css.itemMeta}>running</span>}
                </div>
              ))}
            </div>
          )}

          {filteredWorkspaces.length > 0 && (
            <div className={css.section}>
              <div className={css.sectionLabel}>Workspaces</div>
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
                    {isCurrentWorkspace && <span className={css.itemMeta}>current</span>}
                    <span className={css.itemMeta}>{item.sessionIds.length} session{item.sessionIds.length !== 1 ? 's' : ''}</span>
                  </button>
                )
              })}
            </div>
          )}

          {filteredShortcuts.length > 0 && (
            <div className={css.section}>
              <div className={css.sectionLabel}>Shortcuts</div>
              {filteredShortcuts.map(s => (
                <div key={s.keys} className={css.item} role="option" tabIndex={-1}>
                  <span className={css.itemLabel}>{s.label}</span>
                  <kbd className={css.kbd}>{s.keys}</kbd>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )

  return createPortal(content, document.body)
}
