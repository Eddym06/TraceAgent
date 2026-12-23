import { useId, useState, type ClipboardEvent, type FormEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import type { EnvyClockRequestItem } from '@eddym06/traceagent-envyclock/types'
import {
  Button, IconChevronDownOutline14, IconChevronUpOutline14, IconShieldOutline16, Switch, Tag,
} from '@eddym06/traceagent-client-ui-primitives'
import type { EnvyClockFormProps, FormDraft, PendingForm } from './contract.ts'
import css from './EnvyClockForm.module.css'

type Translate = EnvyClockFormProps['t']

type Problem = 'missing' | 'tooShort'

/** Why one field cannot be saved yet, or undefined. */
function problemOf(item: EnvyClockRequestItem, value: string, minLength: number): Problem | undefined {
  if (value === '') return item.optional || item.stored ? undefined : 'missing'
  return value.length < minLength ? 'tooShort' : undefined
}

/** What saving newly allows for one value; the user agrees to it with the button, so it is never behind Details. */
function grantOf(item: EnvyClockRequestItem, t: Translate): string {
  return [
    ...item.newHosts.length === 0 ? [] : [t(item.stored ? 'grantNewHosts' : 'grantHosts', { hosts: item.newHosts.join(', ') })],
    ...item.scope === 'global' && !item.stored ? [t('scopeGlobal')] : [],
  ].join(' · ')
}

/** One value: its name, the field to paste it into, and what saving it allows. */
function ValueField({ item, value, problem, minLength, onChange, t }: {
  item: EnvyClockRequestItem
  value: string
  problem: Problem | undefined
  minLength: number
  onChange: (value: string) => void
  t: Translate
}): ReactNode {
  const [shown, setShown] = useState(false)
  const id = useId()
  const lines = value.split('\n').length
  const grant = grantOf(item, t)
  const reported = value === '' ? item.problem : undefined
  const message = problem === undefined ? reported : t(problem, { count: String(minLength) })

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
        <span className={css.nameRow}>
          <code className={css.name}>{item.name}</code>
          {item.stored && <Tag tone="success">{t('stored')}</Tag>}
          {item.optional && <Tag tone="quiet">{t('optional')}</Tag>}
        </span>
      </div>
      <div className={css.fieldMain}>
        <div className={clsx(css.inputRow, message !== undefined && css.inputRowInvalid)}>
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
                  title={item.purpose}
                  placeholder={t(item.stored ? 'placeholderStored' : 'placeholder')}
                  aria-describedby={`${id}-grant ${id}-problem`}
                  aria-invalid={message !== undefined}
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
        <p className={css.problem} id={`${id}-problem`} role="status">{message}</p>
        <p className={css.grant} id={`${id}-grant`}>{grant}</p>
      </div>
    </div>
  )
}

/** Everything about one value that saving does not newly allow: its purpose and its whole reach. */
function ValueDetails({ item, t }: { item: EnvyClockRequestItem; t: Translate }): ReactNode {
  return (
    <div>
      <dt className={css.detailTerm}>{item.label}</dt>
      <dd className={css.detailText}>
        {item.purpose}
        {' '}
        {t(item.scope === 'global' ? 'scopeGlobal' : 'scopeWorkspace')}
        {'. '}
        {item.hosts.length === 0 ? t('noHosts') : t('hosts', { hosts: item.hosts.join(', ') })}
      </dd>
    </div>
  )
}

function FormCard({ pending, t }: { pending: PendingForm; t: Translate }): ReactNode {
  const { reason, items, protection, minLength } = pending.request
  const [draft, setDraft] = useState(pending.draft)
  const [checked, setChecked] = useState(false)
  const [details, setDetails] = useState(false)
  const id = useId()
  const { values, commands, collapsed } = draft
  const valueOf = (item: EnvyClockRequestItem): string => values[item.name] ?? ''
  const change = (part: Partial<FormDraft>): void => {
    const next = { ...draft, ...part }
    pending.keep(next)
    setDraft(next)
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    setChecked(true)
    if (items.some(item => problemOf(item, valueOf(item), minLength) !== undefined)) return
    pending.answer({ kind: 'submitted', commands, values: items.map(item => ({ name: item.name, value: valueOf(item) })) })
  }

  return (
    <form className={css.card} aria-labelledby={`${id}-title`} autoComplete="off" onSubmit={submit}>
      <header className={css.header}>
        <span className={css.shield} aria-hidden="true"><IconShieldOutline16 /></span>
        <div className={css.heading} role="status">
          <h2 className={css.title} id={`${id}-title`}>
            {items.length === 1 ? t('titleOne') : t('titleMany', { count: String(items.length) })}
          </h2>
        </div>
        <button
          type="button"
          className={css.iconButton}
          aria-label={t(collapsed ? 'maximize' : 'minimize')}
          title={t(collapsed ? 'maximize' : 'minimize')}
          aria-expanded={!collapsed}
          onClick={() => { change({ collapsed: !collapsed }) }}
        >
          {collapsed ? <IconChevronUpOutline14 /> : <IconChevronDownOutline14 />}
        </button>
      </header>
      {!collapsed && (
        <>
          <div className={css.body}>
            <p className={css.reason}>{reason}</p>
            {items.map(item => (
              <ValueField
                key={item.name}
                item={item}
                value={valueOf(item)}
                problem={checked ? problemOf(item, valueOf(item), minLength) : undefined}
                minLength={minLength}
                onChange={(value) => { change({ values: { ...values, [item.name]: value } }) }}
                t={t}
              />
            ))}
            {details && (
              <div className={css.details} id={`${id}-details`}>
                <div className={css.commands}>
                  <Switch
                    checked={commands === 'allow'}
                    label={t('commands')}
                    onChange={(next) => { change({ commands: next ? 'allow' : 'ask' }) }}
                  />
                  <div>
                    <div className={css.detailTerm} aria-hidden="true">{t('commands')}</div>
                    <p className={css.detailText}>{t('commandsHint')}</p>
                  </div>
                </div>
                <dl className={css.detailList}>
                  {items.map(item => <ValueDetails key={item.name} item={item} t={t} />)}
                </dl>
                <p className={css.detailText}>{t(protection === 'windows-account' ? 'protectionWindows' : 'protectionFile')}</p>
              </div>
            )}
          </div>
          <footer className={css.footer}>
            <button
              type="button"
              className={css.detailsButton}
              aria-expanded={details}
              aria-controls={`${id}-details`}
              onClick={() => { setDetails(!details) }}
            >
              {t(details ? 'detailsHide' : 'details')}
              {details ? <IconChevronDownOutline14 /> : <IconChevronUpOutline14 />}
            </button>
            {commands === 'allow' && !details && <span className={css.grant}>{t('grantCommands')}</span>}
            <div className={css.actions}>
              <Button size="sm" variant="ghost" onClick={() => { pending.answer({ kind: 'declined' }) }}>{t('decline')}</Button>
              <Button size="sm" variant="primary" type="submit">{t('save')}</Button>
            </div>
          </footer>
        </>
      )}
    </form>
  )
}

/**
 * The card above the composer while the user has a form to answer. The agent
 * and the composer go on working beside it.
 * @param props - the Session's open form and the locale seat.
 * @returns the card, fresh for every request, or nothing.
 */
export function EnvyClockForm({ useOpenForm, t }: EnvyClockFormProps): ReactNode {
  const pending = useOpenForm(form => form)
  return pending === undefined ? null : <FormCard key={pending.key} pending={pending} t={t} />
}
