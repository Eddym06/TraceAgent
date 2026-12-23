import { useId, useState, type ClipboardEvent, type FormEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import type { EnvyClockCommandUse, EnvyClockRequestItem } from '@eddym06/traceagent-envyclock/types'
import {
  Button, IconChevronDownOutline14, IconChevronUpOutline14, IconShieldOutline16, Switch, Tag,
} from '@eddym06/traceagent-client-ui-primitives'
import type { EnvyClockFormProps, PendingForm } from './contract.ts'
import css from './EnvyClockForm.module.css'

type Translate = EnvyClockFormProps['t']

type Problem = 'missing' | 'tooShort'

/** Why one field cannot be saved yet, or undefined. */
function problemOf(item: EnvyClockRequestItem, value: string, minLength: number): Problem | undefined {
  if (value === '') return item.optional || item.stored ? undefined : 'missing'
  return value.length < minLength ? 'tooShort' : undefined
}

/** One value: what it is, where it may go, and the field to paste it into. */
function ValueField({ item, value, problem, minLength, autoFocus, onChange, t }: {
  item: EnvyClockRequestItem
  value: string
  problem: Problem | undefined
  minLength: number
  autoFocus: boolean
  onChange: (value: string) => void
  t: Translate
}): ReactNode {
  const [shown, setShown] = useState(false)
  const id = useId()
  const lines = value.split('\n').length

  // A single-line field drops line breaks, which would corrupt a private key or a service-account file.
  const paste = (event: ClipboardEvent<HTMLInputElement>): void => {
    const text = event.clipboardData.getData('text').replace(/(?:\r?\n)+$/, '')
    if (!text.includes('\n')) return
    event.preventDefault()
    onChange(text)
  }

  return (
    <div className={css.field}>
      <div className={css.fieldHead}>
        <label className={css.label} htmlFor={id}>{item.label}</label>
        <code className={css.name}>{item.name}</code>
        {item.stored && <Tag tone="success">{t('stored')}</Tag>}
        {item.optional && <Tag tone="quiet">{t('optional')}</Tag>}
      </div>
      <p className={css.purpose} id={`${id}-purpose`}>{item.purpose}</p>
      <div className={clsx(css.inputRow, problem !== undefined && css.inputRowInvalid)}>
        {lines > 1
          ? (
            <>
              <output className={css.multiline} id={id}>{t('lines', { count: String(lines) })}</output>
              <button type="button" className={css.inputAction} onClick={() => { onChange('') }}>{t('clear')}</button>
            </>
          )
          : (
            <>
              <input
                id={id}
                className={css.input}
                type={shown ? 'text' : 'password'}
                value={value}
                placeholder={t(item.stored ? 'placeholderStored' : 'placeholder')}
                aria-describedby={`${id}-purpose ${id}-problem`}
                aria-invalid={problem !== undefined}
                autoFocus={autoFocus}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                data-1p-ignore
                data-lpignore="true"
                onPaste={paste}
                onChange={(event) => { onChange(event.target.value) }}
              />
              {value !== '' && (
                <button type="button" className={css.inputAction} aria-pressed={shown} onClick={() => { setShown(!shown) }}>
                  {t(shown ? 'hide' : 'show')}
                </button>
              )}
            </>
          )}
      </div>
      <p className={css.problem} id={`${id}-problem`} role="status">
        {problem === undefined ? null : t(problem, { count: String(minLength) })}
      </p>
      <p className={css.reach}>
        <span>{t(item.scope === 'global' ? 'scopeGlobal' : 'scopeWorkspace')}</span>
        <span aria-hidden="true">·</span>
        {item.hosts.length === 0
          ? <span>{t('noHosts')}</span>
          : (
            <>
              <span>{t('hosts')}</span>
              {item.hosts.map(host => (
                <span key={host} className={css.host}>
                  {host}
                  {item.stored && item.newHosts.includes(host) && <Tag tone="warning">{t('hostNew')}</Tag>}
                </span>
              ))}
            </>
          )}
      </p>
    </div>
  )
}

function FormCard({ pending, t }: { pending: PendingForm; t: Translate }): ReactNode {
  const { reason, items, protection, minLength } = pending.request
  // The typed values exist only in this component: no store, no draft, and nothing left once it unmounts.
  const [values, setValues] = useState<Readonly<Record<string, string>>>({})
  const [checked, setChecked] = useState(false)
  const [commands, setCommands] = useState<EnvyClockCommandUse>(items.every(item => item.commands === 'allow') ? 'allow' : 'ask')
  const [minimized, setMinimized] = useState(false)
  const titleId = useId()
  const valueOf = (item: EnvyClockRequestItem): string => values[item.name] ?? ''

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    setChecked(true)
    if (items.some(item => problemOf(item, valueOf(item), minLength) !== undefined)) return
    pending.answer({ kind: 'submitted', commands, values: items.map(item => ({ name: item.name, value: valueOf(item) })) })
  }

  return (
    <div className={css.frame}>
      <form className={clsx(css.card, minimized && css.cardMinimized)} aria-labelledby={titleId} autoComplete="off" onSubmit={submit}>
        <header className={css.header}>
          <span className={css.shield} aria-hidden="true"><IconShieldOutline16 /></span>
          <div className={css.heading}>
            <div className={css.eyebrow}>{t('eyebrow')}</div>
            <h2 className={css.title} id={titleId}>
              {items.length === 1 ? t('titleOne') : t('titleMany', { count: String(items.length) })}
            </h2>
          </div>
          <button
            type="button"
            className={css.iconButton}
            aria-label={t(minimized ? 'maximize' : 'minimize')}
            title={t(minimized ? 'maximize' : 'minimize')}
            aria-expanded={!minimized}
            onClick={() => { setMinimized(!minimized) }}
          >
            {minimized ? <IconChevronUpOutline14 /> : <IconChevronDownOutline14 />}
          </button>
        </header>
        {!minimized && (
          <>
            <div className={css.body}>
              <p className={css.reason}>{reason}</p>
              <p className={css.promise}>{t('promise')}</p>
              {items.map((item, index) => (
                <ValueField
                  key={item.name}
                  item={item}
                  value={valueOf(item)}
                  problem={checked ? problemOf(item, valueOf(item), minLength) : undefined}
                  minLength={minLength}
                  autoFocus={index === 0}
                  onChange={(value) => { setValues(current => ({ ...current, [item.name]: value })) }}
                  t={t}
                />
              ))}
              <div className={css.commands}>
                <Switch checked={commands === 'allow'} label={t('commands')} onChange={(next) => { setCommands(next ? 'allow' : 'ask') }} />
                <div>
                  <div className={css.commandsLabel} aria-hidden="true">{t('commands')}</div>
                  <p className={css.hint}>{t('commandsHint')}</p>
                </div>
              </div>
            </div>
            <footer className={css.footer}>
              <p className={css.protection}>{t(protection === 'windows-account' ? 'protectionWindows' : 'protectionFile')}</p>
              <div className={css.actions}>
                <Button variant="outline" onClick={() => { pending.answer({ kind: 'declined' }) }}>{t('decline')}</Button>
                <Button variant="primary" type="submit">{t('save')}</Button>
              </div>
            </footer>
          </>
        )}
      </form>
    </div>
  )
}

/**
 * The form that replaces the composer while an agent waits for stored values.
 * @param props - the matched pending form and the locale seat.
 * @returns the form card, fresh for every request.
 */
export function EnvyClockForm({ matched, t }: EnvyClockFormProps): ReactNode {
  return <FormCard key={matched.key} pending={matched} t={t} />
}
