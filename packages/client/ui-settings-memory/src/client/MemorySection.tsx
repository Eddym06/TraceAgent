import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import type {
  AgentMemoryEntryRow, AgentMemoryForgetResult, AgentMemoryRememberResult, AgentMemoryWorkspaceRow,
} from '@eddym06/traceagent-api-remotes/client'
import { Button, IconChevronDownOutline14, Menu } from '@eddym06/traceagent-client-ui-primitives'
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

/** One entry card: an editable textarea, its own Save/Delete, and last-updated stamp. */
function EntryCard({ entry, t, onSave, onDelete }: {
  entry: AgentMemoryEntryRow
  t: Translate
  onSave: (id: string, text: string) => Promise<AgentMemoryRememberResult>
  onDelete: (id: string) => Promise<void>
}): ReactNode {
  const [draft, setDraft] = useState(entry.text)
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fieldId = useId()
  useEffect(() => { setDraft(entry.text) }, [entry.text])

  const dirty = draft.trim() !== entry.text
  const save = async (): Promise<void> => {
    setBusy('save')
    setError(null)
    const result = await onSave(entry.id, draft)
    if (!result.ok) setError(t('failed', { reason: result.error }))
    setBusy(null)
  }
  const remove = async (): Promise<void> => {
    if (!confirming) { setConfirming(true); return }
    setBusy('delete')
    await onDelete(entry.id)
  }

  return (
    <li className={css.card} data-memory-entry={entry.id}>
      <label className={css.visuallyHidden} htmlFor={fieldId}>{t('fieldText')}</label>
      <textarea
        id={fieldId}
        className={css.textarea}
        rows={2}
        value={draft}
        disabled={busy !== null}
        onChange={(event) => { setDraft(event.target.value) }}
      />
      <div className={css.cardFooter}>
        <span className={css.meta}>{t('updated', { when: new Date(entry.updatedAt).toLocaleString() })}</span>
        <div className={css.actions}>
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null || !dirty || draft.trim() === ''}
            onClick={() => { void save() }}
          >
            {busy === 'save' ? t('saving') : t('save')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className={confirming ? css.danger : undefined}
            disabled={busy !== null}
            onClick={() => { void remove() }}
          >
            {confirming ? t('deleteConfirm') : t('delete')}
          </Button>
        </div>
      </div>
      {error === null ? null : <p className={css.note} role="alert">{error}</p>}
    </li>
  )
}

/** The add-entry form: one textarea and a submit button. */
function AddForm({ t, onAdd }: {
  t: Translate
  onAdd: (text: string) => Promise<AgentMemoryRememberResult>
}): ReactNode {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fieldId = useId()

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const result = await onAdd(text)
    if (result.ok) setText('')
    else setError(t('failed', { reason: result.error }))
    setBusy(false)
  }

  return (
    <form className={css.form} onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <label className={css.label} htmlFor={fieldId}>{t('fieldNewText')}</label>
      <textarea
        id={fieldId}
        className={css.textarea}
        rows={2}
        value={text}
        placeholder={t('newPlaceholder')}
        onChange={(event) => { setText(event.target.value) }}
      />
      {error === null ? null : <p className={css.note} role="alert">{error}</p>}
      <div className={css.actions}>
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

/**
 * Render the Memory settings section.
 * @param props - see {@link MemorySectionProps}.
 * @returns the section body.
 */
export function MemorySection({ listWorkspaces, listEntries, remember, forget, t }: MemorySectionProps): ReactNode {
  const [workspaces, setWorkspaces] = useState<AgentMemoryWorkspaceRow[] | undefined>(undefined)
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined)
  const [state, setState] = useState<EntriesState>({ status: 'loading' })
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    let current = true
    void listWorkspaces().then((rows) => {
      if (!current) return
      setWorkspaces(rows)
      setSelectedId(previous => previous !== undefined && rows.some(row => row.id === previous) ? previous : rows[0]?.id)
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
    void load(selectedId)
  }, [selectedId, load])

  const refresh = (): void => { if (selectedId !== undefined) void load(selectedId) }

  return (
    <section className={css.section}>
      <header className={css.heading}>
        <div>
          <h3>{t('title')}</h3>
          <p className={css.hint}>{t('subtitle')}</p>
        </div>
        <div className={css.actions}>
          <Button size="sm" variant="outline" onClick={refresh} disabled={selectedId === undefined}>
            {t('refresh')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={selectedId === undefined}
            onClick={() => { setAdding(value => !value) }}
          >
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
              <WorkspacePicker workspaces={workspaces} selectedId={selectedId} onSelect={setSelectedId} t={t} />

              {adding && selectedId !== undefined
                ? (
                  <AddForm
                    t={t}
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
              {state.status === 'ready' && state.entries.length === 0 ? <p className={css.hint}>{t('empty')}</p> : null}
              {state.status === 'ready' && state.entries.length > 0 && selectedId !== undefined
                ? (
                  <ul className={css.list}>
                    {state.entries.map(entry => (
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
