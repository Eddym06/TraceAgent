import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import type {
  McpActionResult, McpAddInput, McpManagerSnapshot, McpServerRow,
} from '@eddym06/traceagent-api-remotes/client'
import { Button, Input, Pill, StateDot, Tag } from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './McpSettingsTab.module.css'

/** Registration-side Remote face used by the tab. */
export interface McpSettingsTabInjected {
  /** Read the current MCP rows. */
  list: () => Promise<McpManagerSnapshot>
  /** Append one server row. */
  add: (input: McpAddInput) => Promise<McpActionResult>
  /** Remove one server row by its Loader entry id. */
  remove: (id: string) => Promise<McpActionResult>
  /** Store a description, or have the model write one when `description` is omitted. */
  describe: (id: string, description?: string) => Promise<McpActionResult>
}

/** Full component props assembled by the Settings slot renderer. */
export type McpSettingsTabProps =
  PropsRuntime<'settings.plugins.tab'>
  & PropsLocale<'settings.mcp'>
  & InjectFace<McpSettingsTabInjected>

type Translate = McpSettingsTabProps['t']

type ViewState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly snapshot: McpManagerSnapshot }

/** Connection summary of a row: a live tool count, or not connected. */
function ConnectionState({ row, t }: { row: McpServerRow; t: Translate }): ReactNode {
  const connected = row.toolCount > 0
  return (
    <span className={css.connection}>
      <StateDot state={connected ? 'done' : 'idle'} />
      <Tag tone={connected ? 'success' : 'neutral'}>
        {connected ? t('toolCount', { count: row.toolCount }) : t('notConnected')}
      </Tag>
    </span>
  )
}

/** The launch line of a row: command and arguments, or the endpoint. */
function launchLine(row: McpServerRow): string {
  return row.url === '' ? [row.command, ...row.args].join(' ') : row.url
}

/** One configured server with its editable description and removal. */
function ServerCard({ row, injected, t, onChanged }: {
  row: McpServerRow
  injected: McpSettingsTabInjected
  t: Translate
  onChanged: () => void
}): ReactNode {
  const [draft, setDraft] = useState(row.description)
  const [busy, setBusy] = useState<'save' | 'generate' | 'remove' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const fieldId = useId()
  // A refresh that brings a new stored description replaces an untouched draft.
  useEffect(() => { setDraft(row.description) }, [row.description])

  const run = useCallback(async (kind: 'save' | 'generate' | 'remove', action: () => Promise<McpActionResult>, success: string) => {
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
    <li className={css.card} data-mcp-row={row.id}>
      <div className={css.cardHeader}>
        <strong className={css.serverName}>{row.serverName}</strong>
        <Tag tone="info">{row.transport === 'streamable-http' ? t('transportHttp') : t('transportStdio')}</Tag>
        <ConnectionState row={row} t={t} />
      </div>
      <code className={css.launch} title={launchLine(row)}>{launchLine(row)}</code>
      {row.envKeys.length === 0
        ? null
        : <p className={css.meta}>{t('envKeys')}: {row.envKeys.join(', ')}</p>}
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
          onClick={() => { void run('save', () => injected.describe(row.id, draft.trim()), t('saved')) }}
        >
          {t('saveDescription')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy !== null}
          onClick={() => { void run('generate', () => injected.describe(row.id), t('saved')) }}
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
            void run('remove', () => injected.remove(row.id), t('removed'))
          }}
        >
          {confirming ? t('removeConfirm') : t('remove')}
        </Button>
      </div>
      {note === null ? null : <p className={css.note} role="status">{note}</p>}
    </li>
  )
}

/** The add-server form. */
function AddForm({ injected, t, onAdded }: {
  injected: McpSettingsTabInjected
  t: Translate
  onAdded: (message: string) => void
}): ReactNode {
  const [serverName, setServerName] = useState('')
  const [transport, setTransport] = useState<'stdio' | 'streamable-http'>('stdio')
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  const [url, setUrl] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameId = useId()
  const commandId = useId()
  const argsId = useId()
  const urlId = useId()
  const descriptionId = useId()

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await injected.add({
        serverName: serverName.trim(),
        transport,
        description: description.trim(),
        ...transport === 'stdio'
          ? { command: command.trim(), args: args.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '') }
          : { url: url.trim() },
      })
      if (result.ok) onAdded(result.describing === true ? t('addedDescribing') : t('added'))
      else setError(t('failed', { reason: result.error ?? '' }))
    } catch (failure) {
      setError(t('failed', { reason: failure instanceof Error ? failure.message : String(failure) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className={css.form}
      onSubmit={(event) => { event.preventDefault(); void submit() }}
    >
      <label className={css.label} htmlFor={nameId}>{t('fieldServerName')}</label>
      <Input
        id={nameId}
        value={serverName}
        maxLength={32}
        autoComplete="off"
        onChange={(event) => { setServerName(event.target.value) }}
      />
      <p className={css.hint}>{t('fieldServerNameHint')}</p>
      <span className={css.label}>{t('fieldTransport')}</span>
      <div className={css.segments} role="group" aria-label={t('fieldTransport')}>
        <Pill active={transport === 'stdio'} onClick={() => { setTransport('stdio') }}>{t('transportStdio')}</Pill>
        <Pill active={transport === 'streamable-http'} onClick={() => { setTransport('streamable-http') }}>
          {t('transportHttp')}
        </Pill>
      </div>
      {transport === 'stdio'
        ? (
          <>
            <label className={css.label} htmlFor={commandId}>{t('fieldCommand')}</label>
            <Input id={commandId} value={command} autoComplete="off" onChange={(event) => { setCommand(event.target.value) }} />
            <label className={css.label} htmlFor={argsId}>{t('fieldArgs')}</label>
            <textarea
              id={argsId}
              className={css.textarea}
              rows={3}
              value={args}
              onChange={(event) => { setArgs(event.target.value) }}
            />
          </>
        )
        : (
          <>
            <label className={css.label} htmlFor={urlId}>{t('fieldUrl')}</label>
            <Input id={urlId} value={url} autoComplete="off" onChange={(event) => { setUrl(event.target.value) }} />
          </>
        )}
      <label className={css.label} htmlFor={descriptionId}>{t('fieldDescription')}</label>
      <textarea
        id={descriptionId}
        className={css.textarea}
        rows={3}
        value={description}
        placeholder={t('descriptionPlaceholder')}
        onChange={(event) => { setDescription(event.target.value) }}
      />
      <p className={css.hint}>{t('fieldDescriptionHint')}</p>
      {error === null ? null : <p className={css.note} role="alert">{error}</p>}
      <div className={css.actions}>
        <Button type="submit" size="sm" variant="primary" disabled={busy || serverName.trim() === ''}>
          {busy ? t('adding') : t('submit')}
        </Button>
      </div>
    </form>
  )
}

/**
 * Render the MCP settings tab.
 * @param props - see {@link McpSettingsTabProps}.
 * @returns the tab body.
 */
export function McpSettingsTab({ list, add, remove, describe, t }: McpSettingsTabProps): ReactNode {
  const injected: McpSettingsTabInjected = { list, add, remove, describe }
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

  useEffect(() => {
    void load()
    // A freshly added server connects a moment later; a slow refresh picks up its tool count.
    const timer = setInterval(() => { void load() }, 5000)
    return () => { clearInterval(timer) }
  }, [load])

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
        ? (
          <AddForm
            injected={injected}
            t={t}
            onAdded={(message) => { setAdding(false); setNotice(message); void load() }}
          />
        )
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
      {view.status === 'ready' && view.snapshot.rows.length === 0 ? <p className={css.hint}>{t('empty')}</p> : null}
      {view.status === 'ready' && view.snapshot.rows.length > 0
        ? (
          <ul className={css.list}>
            {view.snapshot.rows.map(row => (
              <ServerCard
                key={row.id}
                row={row}
                injected={injected}
                t={t}
                onChanged={() => { void load() }}
              />
            ))}
          </ul>
        )
        : null}
      {view.status === 'ready'
        ? <p className={css.meta}>{t('patchFile')}: <code>{view.snapshot.path}</code></p>
        : null}
    </section>
  )
}
