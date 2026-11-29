/**
 * The composer's mode selector (Ask, Plan, Agent, Creator).
 *
 * The mode decides how the agent behaves; the access selector beside it still
 * decides its reach. A mode that seeds full access asks for an explicit
 * acknowledgement first. Creator adds tools, so it is only offered while the
 * conversation has not started; Ask, Plan and Agent can be switched any time.
 */

import { useEffect, useState } from 'react'
import type { SnapshotStore } from '@eddym06/traceagent-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import {
  Button, IconAgentPresetOutline16, IconChevronDownOutline14, Menu, Modal, RiskConfirmation, type MenuEntry,
} from '@eddym06/traceagent-client-ui-primitives'
// Type-only: pulls the ui-conversation SlotMap merge (the composer's left row).
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import { ModeIcon } from './ModeIcon.tsx'
import { modeOptions, type AgentPresetSettingsState } from './settings-store.ts'
import { presetDisplayText } from './locales.ts'
import css from './ModeSelect.module.css'

/** Modes that share one tool catalog, so a started conversation may move between them. */
const SWITCHABLE = new Set(['manual', 'plan', 'agent'])
/** Retired preset ids a stored session may still report, and their replacement. */
const LEGACY: Readonly<Record<string, string>> = { standard: 'agent', ptc: 'agent', minimal: 'manual', ask: 'manual', cordis: 'creator' }
/** Menu order of the shipped modes; other presets follow. */
const ORDER = ['manual', 'plan', 'agent', 'creator']
/** Menu id of the bottom entry that opens the instructions editor. */
const CUSTOMIZE = '__customize__'
/** Access value whose mode must be acknowledged before it is applied. */
const FULL_ACCESS = 'danger-full-access'

/** Registration-side business face for the selector. */
export interface ModeSelectInjected {
  hooks: {
    /** Roster snapshot bound by the renderer as useAgentPresets. */
    agentPresets: SnapshotStore<AgentPresetSettingsState>
  }
  /** Read the roster. */
  load: () => Promise<void>
  /** Save the user's instructions for every mode; resolves to a failure text, or undefined. */
  saveInstructions: (instructions: Record<string, string>) => Promise<string | undefined>
  /** Switch one session's mode; resolves to a refusal text, or undefined. */
  select: (sessionId: string, id: string) => Promise<string | undefined>
}

/** Full component props. */
export type ModeSelectProps =
  PropsRuntime<'conversation.input.left'>
  & PropsLocale<'settings.agentPreset'>
  & InjectFace<ModeSelectInjected>

/**
 * Render the mode selector.
 * @param props - composed slot props.
 * @returns the selector, or null when the session records no mode.
 */
export function ModeSelect({
  sessionId, useSessions, useAgentPresets, load, select, saveInstructions, t,
}: ModeSelectProps) {
  const current = useSessions((state) => {
    const value = state.byId[sessionId]?.projectionValues?.agentPreset
    return typeof value === 'string' ? LEGACY[value] ?? value : undefined
  })
  const started = useSessions(state => state.byId[sessionId]?.blank === false)
  const roster = useAgentPresets(state => state.options)
  const stored = useAgentPresets(state => state.instructions)
  const rank = (id: string): number => { const i = ORDER.indexOf(id); return i < 0 ? ORDER.length : i }
  const options = modeOptions(roster).sort((a, b) => rank(a.id) - rank(b.id))
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [acknowledged, setAcknowledged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [customizing, setCustomizing] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [tab, setTab] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    if (current !== undefined) void load()
  }, [current, load])

  if (current === undefined || options.length === 0) return null

  const selectable = (id: string): boolean =>
    !started || (SWITCHABLE.has(current) && SWITCHABLE.has(id))
  const label = (id: string): string => {
    const option = options.find(entry => entry.id === id)
    return option === undefined ? id : presetDisplayText(option, t).name
  }

  const apply = (id: string): void => {
    setBusy(true)
    setError(null)
    void select(sessionId, id)
      .then((refusal) => { if (refusal !== undefined) setError(refusal) })
      .catch(() => { setError(t('modeSwitchFailed')) })
      .finally(() => { setBusy(false) })
  }

  const items: MenuEntry[] = options
    .filter(option => selectable(option.id) || option.id === current)
    .map((option): MenuEntry => {
      const icon = ModeIcon({ id: option.id, size: 16 })
      return { id: option.id, label: label(option.id), ...icon === null ? {} : { icon } }
    })
  items.push({ type: 'separator', id: '__sep__' }, { id: CUSTOMIZE, label: t('customizeMenu') })

  const openCustomize = (): void => {
    setDraft({ ...stored })
    setTab(options.find(option => option.id === current)?.id ?? options[0]?.id ?? '')
    setSaveError(null)
    setCustomizing(true)
  }
  const save = (): void => {
    setSaving(true)
    setSaveError(null)
    const cleaned: Record<string, string> = {}
    for (const [id, text] of Object.entries(draft)) if (text.trim() !== '') cleaned[id] = text
    void saveInstructions(cleaned)
      .then((failure) => {
        if (failure === undefined) { setCustomizing(false); void load() } else setSaveError(failure)
      })
      .catch(() => { setSaveError(t('customizeFailed')) })
      .finally(() => { setSaving(false) })
  }

  const choose = (id: string): void => {
    setOpen(false)
    if (id === CUSTOMIZE) { openCustomize(); return }
    if (id === current) return
    if (id === 'agent' || options.find(option => option.id === id)?.access === FULL_ACCESS) {
      setAcknowledged(false)
      setPending(id)
      return
    }
    apply(id)
  }

  const cancel = (): void => { setPending(null); setAcknowledged(false) }
  const confirm = (): void => {
    if (pending === null || !acknowledged) return
    const id = pending
    cancel()
    apply(id)
  }

  const description = options.find(option => option.id === current)
  const hint = error ?? (description === undefined ? undefined : presetDisplayText(description, t).description)
  return (
    <>
      <Menu
        open={open}
        items={items}
        selectedId={current}
        onSelect={choose}
        onClose={() => { setOpen(false) }}
        side="top"
        portal
        anchor={
          <button
            type="button"
            className={css.trigger}
            data-error={error === null ? undefined : true}
            aria-label={t('modeAria', { name: label(current) })}
            title={hint ? `${label(current)} · ${hint}` : label(current)}
            aria-haspopup="menu"
            aria-expanded={open}
            data-mode={current}
            disabled={busy}
            onClick={() => { setOpen(!open) }}
          >
            <span className={css.icon} aria-hidden>
              {ModeIcon({ id: current, size: 18 }) ?? <IconAgentPresetOutline16 size={16} />}
            </span>
            <span className={css.chevron} aria-hidden><IconChevronDownOutline14 /></span>
          </button>
        }
      />
      {current === 'plan' && started && options.some(o => o.id === 'agent') && (
        <button
          type="button"
          className={css.implementBtn}
          disabled={busy}
          onClick={() => { apply('agent') }}
        >
          {t('implementPlan')}
        </button>
      )}
      <Modal
        open={customizing}
        onClose={() => { setCustomizing(false) }}
        title={t('customizeTitle')}
        description={t('customizeIntro')}
        closeLabel={t('customizeClose')}
        footer={(
          <>
            <Button variant="outline" onClick={() => { setCustomizing(false) }} disabled={saving}>{t('customizeCancel')}</Button>
            <Button variant="primary" onClick={save} disabled={saving}>{t('customizeSave')}</Button>
          </>
        )}
      >
        <div className={css.tabs} role="tablist">
          {options.map(option => (
            <button
              key={option.id}
              type="button"
              role="tab"
              aria-selected={tab === option.id}
              className={css.tab}
              data-active={tab === option.id || undefined}
              onClick={() => { setTab(option.id) }}
            >
              {label(option.id)}
            </button>
          ))}
        </div>
        <textarea
          className={css.editor}
          aria-label={label(tab)}
          value={draft[tab] ?? ''}
          placeholder={t('customizePlaceholder')}
          maxLength={8000}
          onChange={(event) => { setDraft({ ...draft, [tab]: event.target.value }) }}
        />
        {saveError !== null && <p className={css.saveError} role="alert">{saveError}</p>}
      </Modal>
      <RiskConfirmation
        open={pending !== null}
        title={t('agentWarnTitle', { name: pending === null ? '' : label(pending) })}
        description={t('agentWarnDescription')}
        acknowledgeLabel={t('agentWarnAcknowledge')}
        cancelLabel={t('agentWarnCancel')}
        closeLabel={t('agentWarnCancel')}
        confirmLabel={t('agentWarnConfirm')}
        acknowledged={acknowledged}
        disabled={busy}
        onAcknowledgedChange={setAcknowledged}
        onCancel={cancel}
        onConfirm={confirm}
      />
    </>
  )
}
