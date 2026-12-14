import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type {
  AgentMemoryEntryRow, AgentMemoryForgetResult, AgentMemoryRememberResult, AgentMemoryWorkspaceRow,
} from '@eddym06/traceagent-api-remotes/client'
import {
  Button,
  IconChevronDownOutline14,
  IconDatabaseOutline16,
  IconEditOutline16,
  IconPlusOutline16,
  IconRefreshOutline14,
  IconSearchOutline16,
  IconTrashOutline16,
  Menu,
} from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './MemorySection.module.css'

/** Registration-side Remote face used by the section. */
export interface MemorySectionInjected {
  /** List every workspace the user can pick a memory scope from. */
  listWorkspaces: () => Promise<AgentMemoryWorkspaceRow[]>
  /** Read one workspace's durable memory entries. */
  listEntries: (workspaceId: string) => Promise<AgentMemoryEntryRow[]>
  /** Create a new entry, or overwrite an existing one when `id` is given. */
  remember: (workspaceId: string, text: string, id?: string) => Promise<AgentMemoryRememberResult>
  /** Delete one entry. */
  forget: (workspaceId: string, id: string) => Promise<AgentMemoryForgetResult>
}

/** Full component props assembled by the Settings slot renderer. */
export type MemorySectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'settings.memory'>
  & InjectFace<MemorySectionInjected>

type Translate = MemorySectionProps['t']

type EntriesState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly entries: AgentMemoryEntryRow[] }

function formatRelativeTime(timestamp: string | number, t: Translate): string {
  const parsed = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp)
  if (Number.isNaN(parsed)) return String(timestamp)
  const diffMs = Math.max(0, Date.now() - parsed)
  const minutes = Math.floor(diffMs / 60_000)
  if (minutes < 1) return t('justNow')
  if (minutes < 60) return t('minutesAgo', { n: String(minutes) })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('hoursAgo', { n: String(hours) })
  const days = Math.floor(hours / 24)
  if (days < 30) return t('daysAgo', { n: String(days) })
  return new Date(parsed).toLocaleDateString()
}

/** One entry card: clean read mode by default, inline edit on demand. */
function EntryCard({ entry, t, onSave, onDelete }: {
  entry: AgentMemoryEntryRow
  t: Translate
  onSave: (id: string, text: string) => Promise<AgentMemoryRememberResult>
  onDelete: (id: string) => Promise<void>
}): ReactNode {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(entry.text)
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fieldId = useId()
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => { setDraft(entry.text) }, [entry.text])
  useEffect(() => {
    if (editing) textareaRef.current?.focus()
  }, [editing])

  const dirty = draft.trim() !== entry.text
  const cancelEdit = (): void => {
    setDraft(entry.text)
    setError(null)
    setEditing(false)
  }

  const save = async (): Promise<void> => {
    if (!dirty || draft.trim() === '') {
      cancelEdit()
      return
    }
    setBusy('save')
    setError(null)
    const result = await onSave(entry.id, draft)
    if (result.ok) setEditing(false)
    else setError(t('failed', { reason: result.error }))
    setBusy(null)
  }

  const remove = async (): Promise<void> => {
    if (!confirming) { setConfirming(true); return }
    setBusy('delete')
    await onDelete(entry.id)
  }

  const handleEditKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      cancelEdit()
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      void save()
    }
  }

  const exactDate = new Date(entry.updatedAt).toLocaleString()
  const relativeDate = formatRelativeTime(entry.updatedAt, t)

  return (
    <li className={css.card} data-memory-entry={entry.id}>
      {editing
        ? (
          <>
            <label className={css.visuallyHidden} htmlFor={fieldId}>{t('fieldText')}</label>
            <textarea
              ref={textareaRef}
              id={fieldId}
              className={css.textarea}
              rows={3}
              value={draft}
              disabled={busy !== null}
              onKeyDown={handleEditKeyDown}
              onChange={(event) => { setDraft(event.target.value) }}
            />
            <div className={css.cardFooter}>
              <span className={css.meta} title={exactDate}>{t('updated', { when: relativeDate })}</span>
              <div className={css.actions}>
                <Button size="sm" variant="ghost" disabled={busy !== null} onClick={cancelEdit}>
                  {t('cancel')}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy !== null || !dirty || draft.trim() === ''}
                  onClick={() => { void save() }}
                >
                  {busy === 'save' ? t('saving') : t('save')}
                </Button>
              </div>
            </div>
          </>
        )
        : (
          <>
            <p className={css.entryText} onDoubleClick={() => { setConfirming(false); setEditing(true) }}>
              {entry.text}
            </p>
            <div className={css.cardFooter}>
              <span className={css.meta} title={exactDate}>{t('updated', { when: relativeDate })}</span>
              <div className={css.hoverActions} data-confirming={confirming}>
                <button
                  type="button"
                  className={css.iconBtn}
                  aria-label={t('edit')}
                  title={t('edit')}
                  disabled={busy !== null}
                  onClick={() => { setConfirming(false); setEditing(true) }}
                >
                  <IconEditOutline16 size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={confirming ? `${css.iconBtn} ${css.danger}` : css.iconBtn}
                  aria-label={confirming ? t('deleteConfirm') : t('delete')}
                  title={confirming ? t('deleteConfirm') : t('delete')}
                  disabled={busy !== null}
                  onBlur={() => { if (busy !== 'delete') setConfirming(false) }}
                  onKeyDown={(event) => { if (event.key === 'Escape') setConfirming(false) }}
                  onClick={() => { void remove() }}
                >
                  <IconTrashOutline16 size={14} aria-hidden="true" />
                  {confirming ? <span>{t('deleteConfirm')}</span> : null}
                </button>
              </div>
            </div>
          </>
        )}
      {error === null ? null : <p className={css.note} role="alert">{error}</p>}
    </li>
  )
}

/** The add-entry form: one textarea with keyboard shortcuts and Submit/Cancel. */
function AddForm({ t, onAdd, onCancel }: {
  t: Translate
  onAdd: (text: string) => Promise<AgentMemoryRememberResult>
  onCancel: () => void
}): ReactNode {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fieldId = useId()
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => { textareaRef.current?.focus() }, [])

  const submit = async (): Promise<void> => {
    if (text.trim() === '' || busy) return
    setBusy(true)
    setError(null)
    const result = await onAdd(text)
    if (result.ok) setText('')
    else setError(t('failed', { reason: result.error }))
    setBusy(false)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      void submit()
    }
  }

  return (
    <form className={css.form} onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <label className={css.label} htmlFor={fieldId}>{t('fieldNewText')}</label>
      <textarea
        ref={textareaRef}
        id={fieldId}
        className={css.textarea}
        rows={3}
        value={text}
        placeholder={t('newPlaceholder')}
        onKeyDown={handleKeyDown}
        onChange={(event) => { setText(event.target.value) }}
      />
      {error === null ? null : <p className={css.note} role="alert">{error}</p>}
      <div className={css.actions}>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button type="submit" size="sm" variant="primary" disabled={busy || text.trim() === ''}>
          {busy ? t('adding') : t('add')}
        </Button>
      </div>
    </form>
  )
}

/** Workspace switcher: a Menu when there is more than one candidate, plain text otherwise. */
function WorkspacePicker({ workspaces, selectedId, onSelect, t }: {
  workspaces: readonly AgentMemoryWorkspaceRow[]
  selectedId: string | undefined
  onSelect: (id: string) => void
  t: Translate
}): ReactNode {
  const [open, setOpen] = useState(false)
  const selected = workspaces.find(workspace => workspace.id === selectedId)
  if (workspaces.length <= 1) {
    return <p className={css.meta}>{t('workspace')}: {selected?.title ?? t('noWorkspace')}</p>
  }
  return (
    <div className={css.switcherRow}>
      <span className={css.label}>{t('workspace')}</span>
      <Menu
        open={open}
        onClose={() => { setOpen(false) }}
        items={workspaces.map(workspace => ({ id: workspace.id, label: workspace.title }))}
        selectedId={selectedId}
        onSelect={(id) => { setOpen(false); onSelect(id) }}
        align="start"
        portal
        anchor={(
          <button
            type="button"
            className={css.switcher}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => { setOpen(value => !value) }}
          >
            <span>{selected?.title ?? t('noWorkspace')}</span>
            <IconChevronDownOutline14 className={css.chevron} aria-hidden="true" />
          </button>
        )}
      />
    </div>
  )
}

/** The Workspace Memory opens on: the current Session's, else the most recently active one. */
function preferredWorkspace(
  workspaces: readonly { readonly workspaceId: string; readonly sessionIds: readonly string[] }[],
  current: string | undefined,
  sessions: Readonly<Partial<Record<string, { readonly updatedAt: number }>>>,
): string | undefined {
  const owner = current === undefined ? undefined : workspaces.find(item => item.sessionIds.includes(current))
  if (owner !== undefined) return owner.workspaceId
  const activity = (item: { readonly sessionIds: readonly string[] }): number =>
    Math.max(0, ...item.sessionIds.map(id => sessions[id]?.updatedAt ?? 0))
  return workspaces.reduce<(typeof workspaces)[number] | undefined>(
    (latest, item) => latest === undefined || activity(item) > activity(latest) ? item : latest, undefined)?.workspaceId
}

/**
 * Render the Memory settings section.
 * @param props - see {@link MemorySectionProps}.
 * @returns the section body.
 */
export function MemorySection({
  listWorkspaces, listEntries, remember, forget, t, useSessions, useWorkspaces,
}: MemorySectionProps): ReactNode {
  // The Workspace of the open Session; with none open, the one with the latest activity.
  const current = useSessions(state => state.current)
  const byId = useSessions(state => state.byId)
  const registry = useWorkspaces(state => state.items)
  const preferredRef = useRef<string | undefined>(undefined)
  preferredRef.current = preferredWorkspace(registry, current, byId)
  const [workspaces, setWorkspaces] = useState<AgentMemoryWorkspaceRow[] | undefined>(undefined)
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined)
  const [state, setState] = useState<EntriesState>({ status: 'loading' })
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let current = true
    void listWorkspaces().then((rows) => {
      if (!current) return
      setWorkspaces(rows)
      const preferred = rows.find(row => row.id === preferredRef.current)?.id
      setSelectedId(previous => previous !== undefined && rows.some(row => row.id === previous)
        ? previous
        : preferred ?? rows[0]?.id)
    })
    return () => { current = false }
  }, [listWorkspaces])

  const load = useCallback(async (workspaceId: string): Promise<void> => {
    setState({ status: 'loading' })
    try {
      setState({ status: 'ready', entries: await listEntries(workspaceId) })
    } catch {
      setState({ status: 'error' })
    }
  }, [listEntries])

  useEffect(() => {
    if (selectedId === undefined) return
    setQuery('')
    void load(selectedId)
  }, [selectedId, load])

  const refresh = (): void => { if (selectedId !== undefined) void load(selectedId) }

  const entryCount = state.status === 'ready' ? state.entries.length : 0
  const countLabel = entryCount === 1
    ? t('countOne')
    : t('countMany', { count: String(entryCount) })

  const filteredEntries = useMemo(() => {
    if (state.status !== 'ready') return []
    const needle = query.trim().toLowerCase()
    if (needle === '') return state.entries
    return state.entries.filter(entry => entry.text.toLowerCase().includes(needle))
  }, [state, query])

  const showSearch = (state.status === 'ready' && state.entries.length > 3) || query !== ''

  return (
    <section className={css.section}>
      <header className={css.heading}>
        <div>
          <div className={css.titleRow}>
            <h3>{t('title')}</h3>
            {state.status === 'ready' && entryCount > 0 ? <span className={css.badge}>{countLabel}</span> : null}
          </div>
          <p className={css.hint}>{t('subtitle')}</p>
        </div>
        <div className={css.actions}>
          <Button
            size="sm"
            variant="ghost"
            onClick={refresh}
            disabled={selectedId === undefined}
            aria-label={t('refresh')}
            title={t('refresh')}
          >
            <IconRefreshOutline14 size={14} aria-hidden="true" />
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={selectedId === undefined}
            onClick={() => { setAdding(value => !value) }}
          >
            <IconPlusOutline16 size={14} aria-hidden="true" />
            {adding ? t('closeForm') : t('add')}
          </Button>
        </div>
      </header>

      {workspaces === undefined
        ? <p className={css.hint}>{t('loadingWorkspaces')}</p>
        : workspaces.length === 0
          ? <p className={css.hint}>{t('noWorkspaces')}</p>
          : (
            <>
              <div className={css.toolbar}>
                <WorkspacePicker workspaces={workspaces} selectedId={selectedId} onSelect={setSelectedId} t={t} />
                {showSearch
                  ? (
                    <div className={css.searchWrap}>
                      <IconSearchOutline16 size={14} className={css.searchIcon} aria-hidden="true" />
                      <input
                        type="search"
                        className={css.searchInput}
                        value={query}
                        placeholder={t('searchPlaceholder')}
                        aria-label={t('searchPlaceholder')}
                        onChange={(event) => { setQuery(event.target.value) }}
                      />
                    </div>
                  )
                  : null}
              </div>

              {adding && selectedId !== undefined
                ? (
                  <AddForm
                    t={t}
                    onCancel={() => { setAdding(false) }}
                    onAdd={async (text) => {
                      const result = await remember(selectedId, text)
                      if (result.ok) { setAdding(false); refresh() }
                      return result
                    }}
                  />
                )
                : null}

              {state.status === 'loading' ? <p className={css.hint}>{t('loading')}</p> : null}
              {state.status === 'error'
                ? (
                  <p className={css.failure}>
                    {t('error')}
                    <Button size="sm" variant="outline" onClick={refresh}>{t('retry')}</Button>
                  </p>
                )
                : null}
              {state.status === 'ready' && state.entries.length === 0 && !adding
                ? (
                  <div className={css.emptyState}>
                    <IconDatabaseOutline16 size={20} className={css.emptyIcon} aria-hidden="true" />
                    <p className={css.emptyTitle}>{t('empty')}</p>
                    <p className={css.hint}>{t('emptyHint')}</p>
                    <Button size="sm" variant="outline" onClick={() => { setAdding(true) }}>
                      <IconPlusOutline16 size={14} aria-hidden="true" />
                      {t('add')}
                    </Button>
                  </div>
                )
                : null}
              {state.status === 'ready' && state.entries.length > 0 && filteredEntries.length === 0
                ? <p className={css.hint}>{t('noMatches', { query: query.trim() })}</p>
                : null}
              {state.status === 'ready' && filteredEntries.length > 0 && selectedId !== undefined
                ? (
                  <ul className={css.list}>
                    {filteredEntries.map(entry => (
                      <EntryCard
                        key={entry.id}
                        entry={entry}
                        t={t}
                        onSave={async (id, text) => {
                          const result = await remember(selectedId, text, id)
                          if (result.ok) refresh()
                          return result
                        }}
                        onDelete={async (id) => {
                          await forget(selectedId, id)
                          refresh()
                        }}
                      />
                    ))}
                  </ul>
                )
                : null}
            </>
          )}
    </section>
  )
}
