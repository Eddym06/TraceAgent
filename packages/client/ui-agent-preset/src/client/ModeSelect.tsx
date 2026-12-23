/**
 * The composer's mode menu: Agent, Manual and Creator as cards, then one
 * access control for the mode in use.
 *
 * The mode decides how the agent behaves and the access level decides its
 * reach; Agent and Manual each keep their own access, saved for every later
 * session. Creator adds tools, so it is only offered while the conversation has
 * not started.
 */

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { SnapshotStore } from '@eddym06/traceagent-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import {
  Button, IconAgentPresetOutline16, IconCheckOutline14, IconChevronDownOutline14, IconEditOutline16, IconGaugeOutline16,
  Modal, Portal, useAnchoredPosition, useDismissOnOutsidePointer,
} from '@eddym06/traceagent-client-ui-primitives'
// Type-only: pulls the ui-conversation SlotMap merge (the composer's left row).
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import { AccessIcon, ModeIcon } from './ModeIcon.tsx'
import { modeOptions, type AgentPresetSettingsState } from './settings-store.ts'
import { presetDisplayText, type AgentPresetSettingsKey } from './locales.ts'
import { formatLimits, TurnLimitsModal, type TurnLimits } from './TurnLimitsModal.tsx'
import css from './ModeSelect.module.css'

/** Modes that share one tool catalog, so a started conversation may move between them. */
const SWITCHABLE = new Set(['manual', 'agent'])
/** Retired preset ids a stored session may still report, and their replacement. */
const LEGACY: Readonly<Record<string, string>> = { plan: 'agent', standard: 'agent', ptc: 'agent', minimal: 'manual', ask: 'manual', cordis: 'creator' }
/** Menu order of the shipped modes; other presets follow. */
const ORDER = ['agent', 'manual', 'creator']
/** The one-line summary a shipped mode's card shows. */
const SUMMARY: Readonly<Record<string, AgentPresetSettingsKey>> = {
  agent: 'agentSummary', manual: 'manualSummary', creator: 'creatorSummary',
}
/** One access level the mode menu offers beside a mode: its permission preset and the locale keys of its name and hint. */
interface AccessLevel {
  readonly value: string
  readonly nameKey: AgentPresetSettingsKey
  readonly hintKey: AgentPresetSettingsKey
}

/** The access levels in the order the selector shows them. */
export const ACCESS_LEVELS: readonly AccessLevel[] = [
  { value: 'full-access', nameKey: 'accessFull', hintKey: 'accessFullHint' },
  { value: 'semi-access', nameKey: 'accessSemi', hintKey: 'accessSemiHint' },
  { value: 'workspace-write', nameKey: 'accessSandbox', hintKey: 'accessSandboxHint' },
]
/** Access a mode runs on before the user picks one. */
const DEFAULT_ACCESS = 'full-access'

/** The part of the session's permissions projection the menu reads. */
interface PermissionsValue {
  readonly options?: readonly { readonly value: string }[]
  readonly limits?: TurnLimits
}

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
  /** Save one mode's access level and apply it when the session runs that mode; resolves to a failure text, or undefined. */
  setAccess: (sessionId: string, mode: string, access: string) => Promise<string | undefined>
  /** Run one slash command in the session; resolves to whether a command took it. */
  command: (sessionId: string, line: string) => Promise<boolean>
}

/** Full component props. */
export type ModeSelectProps =
  PropsRuntime<'conversation.input.left'>
  & PropsLocale<'settings.agentPreset'>
  & InjectFace<ModeSelectInjected>

/**
 * Render the mode menu.
 * @param props - composed slot props.
 * @returns the selector, or null when the session records no mode.
 */
export function ModeSelect({
  sessionId, useSessions, useAgentPresets, load, select, saveInstructions, setAccess, command, t,
}: ModeSelectProps) {
  const current = useSessions((state) => {
    const value = state.byId[sessionId]?.projectionValues?.agentPreset
    return typeof value === 'string' ? LEGACY[value] ?? value : undefined
  })
  const started = useSessions(state => state.byId[sessionId]?.blank === false)
  // Read without a dependency on the permission plugin: its projection is optional here.
  const permissions = useSessions(state =>
    (state.byId[sessionId]?.projectionValues as Readonly<Record<string, unknown>> | undefined)?.permissions) as PermissionsValue | undefined
  const roster = useAgentPresets(state => state.options)
  const stored = useAgentPresets(state => state.instructions)
  const modeAccess = useAgentPresets(state => state.modeAccess)
  const rank = (id: string): number => { const i = ORDER.indexOf(id); return i < 0 ? ORDER.length : i }
  const options = modeOptions(roster).sort((a, b) => rank(a.id) - rank(b.id))
  const anchorRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const rootRef = useRef<HTMLSpanElement | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [customizing, setCustomizing] = useState(false)
  const [limitsOpen, setLimitsOpen] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [tab, setTab] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const position = useAnchoredPosition({ open, anchorRef, panelRef, side: 'top', gap: 6, margin: 8 })
  useDismissOnOutsidePointer(rootRef, open, setOpen, panelRef)

  useEffect(() => {
    if (current !== undefined) void load()
  }, [current, load])

  if (current === undefined || options.length === 0) return null

  const offered = new Set(permissions?.options?.map(option => option.value))
  const levels = permissions?.options === undefined
    ? ACCESS_LEVELS
    : ACCESS_LEVELS.filter(level => offered.has(level.value))
  const accessOf = (mode: string): string => modeAccess[mode] ?? DEFAULT_ACCESS
  const levelOf = (mode: string): AccessLevel | undefined => ACCESS_LEVELS.find(entry => entry.value === accessOf(mode))
  const selectable = (id: string): boolean =>
    !started || (SWITCHABLE.has(current) && SWITCHABLE.has(id))
  const label = (id: string): string => {
    const option = options.find(entry => entry.id === id)
    return option === undefined ? id : presetDisplayText(option, t).name
  }
  const run = (work: () => Promise<string | undefined>, failure: AgentPresetSettingsKey): void => {
    setBusy(true)
    setError(null)
    void work()
      .then((refusal) => { if (refusal !== undefined) setError(refusal) })
      .catch(() => { setError(t(failure)) })
      .finally(() => { setBusy(false) })
  }
  const applyMode = (id: string): void => { run(() => select(sessionId, id), 'modeSwitchFailed') }
  const applyAccess = (mode: string, access: string): void => {
    run(async () => {
      const failure = await setAccess(sessionId, mode, access)
      if (failure === undefined) await load()
      return failure
    }, 'accessFailed')
  }

  const chooseMode = (id: string): void => {
    setOpen(false)
    if (id !== current) applyMode(id)
  }
  const chooseAccess = (access: string): void => {
    if (access !== accessOf(current)) applyAccess(current, access)
  }

  const openCustomize = (): void => {
    setOpen(false)
    setDraft({ ...stored })
    setTab(current)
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
  const runLimits = (line: string): void => {
    setBusy(true)
    void command(sessionId, line)
      .catch(() => false)
      .finally(() => { setBusy(false) })
  }

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    setOpen(false)
    anchorRef.current?.focus()
  }

  const description = options.find(option => option.id === current)
  const level = SWITCHABLE.has(current) ? levelOf(current) : undefined
  const hint = error ?? (description === undefined ? undefined : presetDisplayText(description, t).description)
  const triggerTitle = [label(current), level === undefined ? undefined : t(level.nameKey), hint]
    .filter(part => part !== undefined && part !== '').join(' · ')

  return (
    <span ref={rootRef} className={css.root}>
      <button
        ref={anchorRef}
        type="button"
        className={css.trigger}
        data-error={error === null ? undefined : true}
        aria-label={t('modeAria', { name: label(current) })}
        title={triggerTitle}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-mode={current}
        disabled={busy}
        onClick={() => { setOpen(!open) }}
        onKeyDown={(event) => {
          // Focus stays on the trigger after a mouse open, so Escape must close from here too.
          if (event.key === 'Escape' && open) { event.preventDefault(); setOpen(false) }
        }}
      >
        <span className={css.icon} aria-hidden>
          {ModeIcon({ id: current, size: 16 }) ?? <IconAgentPresetOutline16 size={16} />}
        </span>
        <span className={css.text}>{label(current)}</span>
        <span className={css.chevron} aria-hidden><IconChevronDownOutline14 /></span>
      </button>
      {open && (
        <Portal>
          <div
            ref={panelRef}
            className={css.panel}
            role="dialog"
            aria-label={t('modeAria', { name: label(current) })}
            style={position ?? { visibility: 'hidden' }}
            onKeyDown={onPanelKeyDown}
          >
            <div className={css.heading}>{t('modeHeading')}</div>
            {options.map((option) => {
              const id = option.id
              const active = id === current
              const enabled = active || selectable(id)
              const summary = SUMMARY[id]
              const text = enabled
                ? summary === undefined ? presetDisplayText(option, t).description : t(summary)
                : t('modeLocked')
              return (
                <button
                  key={id}
                  type="button"
                  className={css.card}
                  data-mode={id}
                  data-active={active || undefined}
                  aria-pressed={active}
                  disabled={!enabled || busy}
                  onClick={() => { chooseMode(id) }}
                >
                  <span className={css.tile} aria-hidden>
                    {ModeIcon({ id, size: 18 }) ?? <IconAgentPresetOutline16 size={16} />}
                  </span>
                  <span className={css.cardText}>
                    <span className={css.cardName}>{label(id)}</span>
                    {text !== undefined && <span className={css.cardSummary}>{text}</span>}
                  </span>
                  <span className={css.check} aria-hidden>{active && <IconCheckOutline14 />}</span>
                </button>
              )
            })}
            {SWITCHABLE.has(current) && levels.length > 0 && (
              <>
                <div className={css.heading}>{t('accessHeading')}</div>
                <div className={css.access} role="radiogroup" aria-label={t('accessAria', { name: label(current) })}>
                  {levels.map(entry => (
                    <button
                      key={entry.value}
                      type="button"
                      role="radio"
                      className={css.accessOption}
                      aria-checked={accessOf(current) === entry.value}
                      data-access={entry.value}
                      disabled={busy}
                      onClick={() => { chooseAccess(entry.value) }}
                    >
                      <AccessIcon access={entry.value} />
                      <span>{t(entry.nameKey)}</span>
                    </button>
                  ))}
                </div>
                {level !== undefined && <p className={css.accessHint} data-access={level.value}>{t(level.hintKey)}</p>}
              </>
            )}
            <div className={css.separator} role="separator" />
            <button type="button" className={css.extraRow} onClick={openCustomize}>
              <span className={css.extraIcon} aria-hidden><IconEditOutline16 size={14} /></span>
              <span className={css.extraLabel}>{t('customizeMenu')}</span>
            </button>
            <button
              type="button"
              className={css.extraRow}
              disabled={busy}
              onClick={() => { setOpen(false); setLimitsOpen(true) }}
            >
              <span className={css.extraIcon} aria-hidden><IconGaugeOutline16 size={14} /></span>
              <span className={css.extraLabel}>{t('limitsMenu')}</span>
              <span className={css.extraValue}>{formatLimits(permissions?.limits, t)}</span>
            </button>
          </div>
        </Portal>
      )}
      {error !== null && (
        // A refused switch leaves the menu on the mode that already ran, so the reason has to show.
        <span className={css.error} role="alert" title={error}>{error}</span>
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
      <TurnLimitsModal
        open={limitsOpen}
        limits={permissions?.limits}
        t={t}
        onClose={() => { setLimitsOpen(false) }}
        onSubmit={runLimits}
      />
    </span>
  )
}
