/**
 * Permission preference row: the default preset for subsequently created
 * sessions. Current-session switches remain on the composer `/permission`
 * control.
 */

import { useEffect, useState } from 'react'
import type { SnapshotStore } from '@eddym06/traceagent-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import {
  IconChevronDownOutline14, Menu, RiskConfirmation,
} from '@eddym06/traceagent-client-ui-primitives'
import type { PermissionSettingsState } from './settings-store.ts'
import type { PermissionSettingsKey } from './locales.ts'
import { displayPermissionPreset, FULL_ACCESS_PRESET } from './presentation.ts'
import css from './PermissionRow.module.css'

/** Access levels chosen per mode in the composer's mode menu, never as this Settings default. */
const MODE_MENU_PRESETS: ReadonlySet<string> = new Set(['semi-access', 'full-access'])

/** Registration-side business face for the host-backed preference. */
export interface PermissionRowInjected {
  hooks: {
    /** Permission settings snapshot bound by the renderer as usePermission. */
    permission: SnapshotStore<PermissionSettingsState>
  }
  /** Load the descriptor when the row first renders. */
  load: () => Promise<void>
  /** Persist one advertised preset. */
  select: (preset: string) => Promise<void>
  /** Persist one confirmation-rule toggle under `confirmBefore`. */
  setConfirmRule?: (rule: 'gitPush' | 'deleteFiles' | 'externalCommands', enabled: boolean) => Promise<void>
}

/** Full component props. */
export type PermissionRowProps =
  PropsRuntime<'settings.general.item'>
  & PropsLocale<'settings.permission'>
  & InjectFace<PermissionRowInjected>

/**
 * Render the new-session Permission default selector.
 * @param props - composed slot props.
 * @returns the row, or null when the host does not expose permission settings.
 */
export function PermissionRow({ load, select, setConfirmRule, usePermission, t }: PermissionRowProps) {
  const state = usePermission(snapshot => snapshot)
  const [open, setOpen] = useState(false)
  const [confirmingFullAccess, setConfirmingFullAccess] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (state.writable && state.status !== 'unavailable') return
    setOpen(false)
    setAcknowledged(false)
    setConfirmingFullAccess(false)
  }, [state.status, state.writable])

  if (state.status === 'unavailable') return null
  const selected = state.options.find(option => option.id === state.currentValue)
  const busy = state.status === 'loading' || state.status === 'saving' || confirmingFullAccess
  const optionLabel = (option: PermissionSettingsState['options'][number]): string =>
    displayPermissionPreset(option.id, option.label, t)
  const label = selected !== undefined ? optionLabel(selected) : (busy ? t('loading') : t('unavailable'))
  const description: string = state.error ?? t('description')
  const confirmBefore = state.confirmBefore ?? { gitPush: true, deleteFiles: false, externalCommands: false }
  const ruleItems: readonly { key: 'gitPush' | 'deleteFiles' | 'externalCommands'; label: string }[] = [
    { key: 'gitPush', label: t('rules.gitPush') },
    { key: 'deleteFiles', label: t('rules.deleteFiles') },
    { key: 'externalCommands', label: t('rules.externalCommands') },
  ]

  return (
    <>
      <div className={css.group}>
        <div className={css.row}>
          <div className={css.rowText}>
            <div className={css.title}>{t('title')}</div>
            <div className={css.desc} role={state.error === null ? undefined : 'alert'}>{description}</div>
          </div>
          <Menu
            open={open}
            onClose={() => { setOpen(false) }}
            items={state.options
              // Semi and Full Access belong to the composer's mode menu; this default covers the other presets.
              .filter(option => !MODE_MENU_PRESETS.has(option.id) || option.id === state.currentValue)
              .map(option => ({ id: option.id, label: optionLabel(option) }))}
            selectedId={state.currentValue}
            onSelect={(id) => {
              setOpen(false)
              if (id === state.currentValue) return
              if (id === FULL_ACCESS_PRESET) {
                setAcknowledged(false)
                setConfirmingFullAccess(true)
                return
              }
              void select(id)
            }}
            align="end"
            portal
            anchor={(
              <button
                type="button"
                className={css.selector}
                aria-haspopup="menu"
                aria-expanded={open}
                disabled={busy || !state.writable || state.options.length === 0}
                onClick={() => { setOpen(value => !value) }}
              >
                {label}
                <IconChevronDownOutline14 className={css.chevron} />
              </button>
            )}
          />
        </div>
        {setConfirmRule !== undefined && state.status === 'ready' && (
          <div className={css.rulesBlock}>
            <div className={css.rulesHeader}>
              <div className={css.rulesTitle}>{t('rules.title')}</div>
              <div className={css.desc}>{t('rules.description')}</div>
            </div>
            <div className={css.rulesList}>
              {ruleItems.map(rule => (
                <label key={rule.key} className={css.ruleToggle}>
                  <input
                    type="checkbox"
                    checked={confirmBefore[rule.key]}
                    disabled={busy || !state.writable}
                    onChange={(event) => { void setConfirmRule(rule.key, event.target.checked) }}
                  />
                  <span>{rule.label}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
      <RiskConfirmation
        open={confirmingFullAccess}
        title={t('confirm.title')}
        description={t('confirm.description')}
        acknowledgeLabel={t('confirm.acknowledge')}
        cancelLabel={t('confirm.cancel')}
        closeLabel={t('close')}
        confirmLabel={t('confirm.enable')}
        acknowledged={acknowledged}
        disabled={!state.writable || state.status === 'saving'}
        onAcknowledgedChange={setAcknowledged}
        onCancel={() => {
          setAcknowledged(false)
          setConfirmingFullAccess(false)
        }}
        onConfirm={() => {
          setAcknowledged(false)
          setConfirmingFullAccess(false)
          void select(FULL_ACCESS_PRESET)
        }}
      />
    </>
  )
}

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Permission row copy. */
    'settings.permission': PermissionSettingsKey
  }
}
