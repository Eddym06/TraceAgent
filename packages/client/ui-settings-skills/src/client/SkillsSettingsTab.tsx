import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import type {
  SkillActionResult, SkillCreateInput, SkillManagerSnapshot, SkillRow,
} from '@eddym06/traceagent-api-remotes/client'
import { Button, Input, Tag } from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './SkillsSettingsTab.module.css'

/** Registration-side Remote face used by the tab. */
export interface SkillsSettingsTabInjected {
  /** Read the current skills. */
  list: () => Promise<SkillManagerSnapshot>
  /** Create one skill bundle. */
  create: (input: SkillCreateInput) => Promise<SkillActionResult>
  /** Delete one managed skill by name. */
  remove: (name: string) => Promise<SkillActionResult>
  /** Store a description, or have the model write one when `description` is omitted. */
  describe: (name: string, description?: string) => Promise<SkillActionResult>
}

/** Full component props assembled by the Settings slot renderer. */
export type SkillsSettingsTabProps =
  PropsRuntime<'settings.plugins.tab'>
  & PropsLocale<'settings.skills'>
  & InjectFace<SkillsSettingsTabInjected>

type Translate = SkillsSettingsTabProps['t']

type ViewState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly snapshot: SkillManagerSnapshot }

/* jscpd:ignore-start -- the Skills tab follows the MCP tab layout card for card; each settings tab is a standalone client plugin. */
/** One skill of this installation with its editable description and removal. */
function ManagedCard({ row, injected, t, onChanged }: {
  row: SkillRow
  injected: SkillsSettingsTabInjected
  t: Translate
  onChanged: () => void
}): ReactNode {
  const [draft, setDraft] = useState(row.description)
  const [busy, setBusy] = useState<'save' | 'generate' | 'remove' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const fieldId = useId()
  useEffect(() => { setDraft(row.description) }, [row.description])

  const run = useCallback(async (kind: 'save' | 'generate' | 'remove', action: () => Promise<SkillActionResult>, success: string) => {
    setBusy(kind)
    setNote(null)
    try {
      const result = await action()
      setNote(result.ok ? success : t('failed', { reason: result.error ?? '' }))
      if (result.ok) onChanged()
    } catch (error) {
      setNote(t('failed', { reason: error instanceof Error ? error.message : String(error) }))
    } finally {
      setBusy(null)
      setConfirming(false)
    }
  }, [onChanged, t])

  const dirty = draft.trim() !== row.description
  return (
    <li className={css.card} data-skill-row={row.name}>
      <div className={css.cardHeader}>
        <strong className={css.serverName}>{row.name}</strong>
        <Tag tone="info">{t('mine')}</Tag>
        {row.modelInvocable ? null : <Tag tone="neutral">{t('notModelInvocable')}</Tag>}
      </div>
      <label className={css.label} htmlFor={fieldId}>{t('fieldDescription')}</label>
      <textarea
        id={fieldId}
        className={css.textarea}
        rows={3}
        value={draft}
        placeholder={row.description === '' ? t('descriptionMissing') : t('descriptionPlaceholder')}
        onChange={(event) => { setDraft(event.target.value) }}
      />
      <div className={css.actions}>
        <Button
          size="sm"
          variant="outline"
          disabled={busy !== null || !dirty || draft.trim() === ''}
          onClick={() => { void run('save', () => injected.describe(row.name, draft.trim()), t('saved')) }}
        >
          {t('saveDescription')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy !== null}
          onClick={() => { void run('generate', () => injected.describe(row.name), t('saved')) }}
        >
          {busy === 'generate' ? t('generating') : t('generateDescription')}
        </Button>
        <span className={css.spacer} />
        <Button
          size="sm"
          variant="ghost"
          className={confirming ? css.danger : undefined}
          disabled={busy !== null}
          onClick={() => {
            if (!confirming) { setConfirming(true); return }
            void run('remove', () => injected.remove(row.name), t('removed'))
          }}
        >
          {confirming ? t('removeConfirm') : t('remove')}
        </Button>
      </div>
      {note === null ? null : <p className={css.note} role="status">{note}</p>}
    </li>
  )
}

/** A skill another source contributes: shown for context, never edited here. */
function ReadOnlyCard({ row, t }: { row: SkillRow; t: Translate }): ReactNode {
  return (
    <li className={css.card} data-skill-row={row.name}>
      <div className={css.cardHeader}>
        <strong className={css.serverName}>{row.name}</strong>
        <Tag tone="neutral">{row.source}</Tag>
        <Tag tone="neutral">{t('readOnly')}</Tag>
      </div>
      <p className={css.note}>{row.description === '' ? t('descriptionMissing') : row.description}</p>
    </li>
  )
}

/** The create-skill form. */
function CreateForm({ injected, t, onCreated }: {
  injected: SkillsSettingsTabInjected
  t: Translate
  onCreated: (message: string) => void
}): ReactNode {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameId = useId()
  const descriptionId = useId()
  const bodyId = useId()

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await injected.create({ name: name.trim(), description: description.trim(), body })
      if (result.ok) onCreated(t('added'))
      else setError(t('failed', { reason: result.error ?? '' }))
    } catch (failure) {
      setError(t('failed', { reason: failure instanceof Error ? failure.message : String(failure) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className={css.form} onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <label className={css.label} htmlFor={nameId}>{t('fieldName')}</label>
      <Input id={nameId} value={name} maxLength={64} autoComplete="off" onChange={(event) => { setName(event.target.value) }} />
      <p className={css.hint}>{t('fieldNameHint')}</p>
      <label className={css.label} htmlFor={descriptionId}>{t('fieldDescription')}</label>
      <textarea
        id={descriptionId}
        className={css.textarea}
        rows={2}
        value={description}
        placeholder={t('descriptionPlaceholder')}
        onChange={(event) => { setDescription(event.target.value) }}
      />
      <p className={css.hint}>{t('fieldDescriptionHint')}</p>
      <label className={css.label} htmlFor={bodyId}>{t('fieldBody')}</label>
      <textarea
        id={bodyId}
        className={css.textarea}
        rows={8}
        value={body}
        onChange={(event) => { setBody(event.target.value) }}
      />
      <p className={css.hint}>{t('fieldBodyHint')}</p>
      {error === null ? null : <p className={css.note} role="alert">{error}</p>}
      <div className={css.actions}>
        <Button type="submit" size="sm" variant="primary" disabled={busy || name.trim() === '' || body.trim() === ''}>
          {busy ? t('adding') : t('submit')}
        </Button>
      </div>
    </form>
  )
}

/**
 * Render the Skills settings tab.
 * @param props - see {@link SkillsSettingsTabProps}.
 * @returns the tab body.
 */
export function SkillsSettingsTab({ list, create, remove, describe, t }: SkillsSettingsTabProps): ReactNode {
  const injected: SkillsSettingsTabInjected = { list, create, remove, describe }
  const [view, setView] = useState<ViewState>({ status: 'loading' })
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setView({ status: 'ready', snapshot: await list() })
    } catch {
      setView({ status: 'error' })
    }
  }, [list])

  useEffect(() => { void load() }, [load])

  const managed = view.status === 'ready' ? view.snapshot.skills.filter(skill => skill.managed) : []
  const others = view.status === 'ready' ? view.snapshot.skills.filter(skill => !skill.managed) : []
  return (
    <section className={css.section}>
      <header className={css.heading}>
        <div>
          <h3>{t('title')}</h3>
          <p className={css.hint}>{t('subtitle')}</p>
        </div>
        <div className={css.actions}>
          <Button size="sm" variant="outline" onClick={() => { void load() }}>{t('refresh')}</Button>
          <Button size="sm" variant="primary" onClick={() => { setAdding(open => !open) }}>
            {adding ? t('closeForm') : t('add')}
          </Button>
        </div>
      </header>
      {notice === null ? null : <p className={css.note} role="status">{notice}</p>}
      {adding
        ? <CreateForm injected={injected} t={t} onCreated={(message) => { setAdding(false); setNotice(message); void load() }} />
        : null}
      {view.status === 'loading' ? <p className={css.hint}>{t('loading')}</p> : null}
      {view.status === 'error'
        ? (
          <p className={css.failure}>
            {t('error')}
            <Button size="sm" variant="outline" onClick={() => { void load() }}>{t('retry')}</Button>
          </p>
        )
        : null}
      {view.status === 'ready' && managed.length === 0 ? <p className={css.hint}>{t('empty')}</p> : null}
      {managed.length > 0
        ? (
          <ul className={css.list}>
            {managed.map(row => (
              <ManagedCard key={row.name} row={row} injected={injected} t={t} onChanged={() => { void load() }} />
            ))}
          </ul>
        )
        : null}
      {others.length > 0
        ? (
          <>
            <h4 className={css.subheading}>{t('sectionOthers')}</h4>
            <ul className={css.list}>
              {others.map(row => <ReadOnlyCard key={row.name} row={row} t={t} />)}
            </ul>
          </>
        )
        : null}
      {view.status === 'ready'
        ? <p className={css.meta}>{t('folder')}: <code>{view.snapshot.root}</code></p>
        : null}
    </section>
  )
}
/* jscpd:ignore-end */
