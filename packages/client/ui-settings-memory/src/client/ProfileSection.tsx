import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { UserProfileView } from '@eddym06/traceagent-api-remotes/client'
import { Button, Switch } from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { MemoryLocaleKey } from './locales.ts'
import css from './MemorySection.module.css'

/** Registration-side Remote face used by the profile section. */
export interface ProfileSectionInjected {
  /** Read the profile. */
  getProfile: () => Promise<UserProfileView>
  /** Correct one dimension; empty removes it. */
  setTrait: (dimension: string, value: string) => Promise<UserProfileView>
  /** Switch the profile on or off. */
  setEnabled: (enabled: boolean) => Promise<UserProfileView>
}

/** Full component props assembled by the Settings slot renderer. */
export type ProfileSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'settings.memory'>
  & InjectFace<ProfileSectionInjected>

function Trait({ dimension, value, t, onSave }: {
  dimension: string
  value: string
  t: ProfileSectionProps['t']
  onSave: (value: string) => void
}): ReactNode {
  const [draft, setDraft] = useState<string | null>(null)
  const label = t(`profileDimension.${dimension}` as MemoryLocaleKey)
  return (
    <li className={draft === null ? `${css.card} ${css.trait}` : css.card}>
      <strong className={css.label}>{label}</strong>
      {draft === null
        ? <p className={css.traitValue}>{value}</p>
        : <textarea className={css.textarea} aria-label={label}
          value={draft} rows={3} onChange={(event) => { setDraft(event.target.value) }} />}
      <div className={`${css.actions} ${css.traitActions}`}>
        {draft === null
          ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => { setDraft(value) }}>{t('profileEdit')}</Button>
              <Button size="sm" variant="ghost" onClick={() => { onSave('') }}>{t('profileDelete')}</Button>
            </>
          )
          : (
            <>
              <Button size="sm" variant="ghost" onClick={() => { setDraft(null) }}>{t('profileCancel')}</Button>
              <Button size="sm" variant="primary" onClick={() => { onSave(draft); setDraft(null) }}>{t('profileSave')}</Button>
            </>
          )}
      </div>
    </li>
  )
}

/** What TraceAgent knows about the person, editable by them. */
export function ProfileSection({ t, getProfile, setTrait, setEnabled }: ProfileSectionProps): ReactNode {
  const [view, setView] = useState<UserProfileView | null>(null)
  const [failed, setFailed] = useState(false)
  const run = useCallback((request: Promise<UserProfileView>): void => {
    setFailed(false)
    request.then(setView, () => { setFailed(true) })
  }, [])
  useEffect(() => { run(getProfile()) }, [run, getProfile])

  return (
    <section className={css.section}>
      <header className={css.heading}>
        <div>
          <div className={css.titleRow}><h3>{t('profileTitle')}</h3></div>
          <p className={css.hint}>{t('profileSubtitle')}</p>
        </div>
        {view === null ? null : (
          <label className={css.actions}>
            <span className={css.label}>{t(view.enabled ? 'profileOn' : 'profileOffShort')}</span>
            <Switch checked={view.enabled} label={t('profileToggle')} onChange={(next) => { run(setEnabled(next)) }} />
          </label>
        )}
      </header>
      {failed
        ? (
          <p className={css.failure} role="alert">
            {t('profileError')}
            <Button size="sm" variant="outline" onClick={() => { run(getProfile()) }}>{t('retry')}</Button>
          </p>
        )
        : null}
      {view === null && !failed ? <p className={css.hint} role="status">{t('profileLoading')}</p> : null}
      {view === null || failed ? null : !view.enabled
        ? <p className={css.hint}>{t('profileOff')}</p>
        : view.traits.length === 0
          ? <p className={css.hint}>{t('profileEmpty')}</p>
          : (
            <ul className={`${css.list} ${css.traits}`}>
              {view.traits.map(trait => (
                <Trait key={trait.dimension} dimension={trait.dimension} value={trait.value}
                  t={t} onSave={(value) => { run(setTrait(trait.dimension, value)) }} />
              ))}
            </ul>
          )}
    </section>
  )
}
