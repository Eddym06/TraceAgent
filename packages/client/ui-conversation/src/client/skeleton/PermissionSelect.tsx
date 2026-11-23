import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import clsx from 'clsx'
import type { AutonomyDialLevel, PermissionSelect as PermissionSelectValue, TurnLimitsSpec } from '@eddym06/traceagent-permission-presets/client'
import {
  Button, IconChevronDownOutline14, IconFolderOpenOutline16, IconTrashOutline16, Menu, Modal, RiskConfirmation,
  SHIELD_OUTLINE_PATH, SHIELD_OUTLINE_STROKE,
} from '@eddym06/traceagent-client-ui-primitives'
import type { MenuEntry } from '@eddym06/traceagent-client-ui-primitives'
import type { ComposerBarProps } from '../contract/slots.ts'
import { en } from '../locales.ts'
import css from './PermissionSelect.module.css'

const FULL_ACCESS = 'danger-full-access'
/** Preset the Sandbox switch selects while it is on. */
const SANDBOX = 'workspace-write'
/** Menu row id of the Sandbox switch (never a preset name). */
const SANDBOX_ROW = '__sandbox'
/** Prefix for autonomy dial menu item ids. */
const AUTONOMY_PREFIX = '__autonomy:'
/** Menu row id that opens the per-turn limits modal. */
const LIMITS_ROW = '__limits'

const AUTONOMY_LEVELS: readonly AutonomyDialLevel[] = ['stepwise', 'guided', 'autonomous']

const AUTONOMY_LABELS: Record<AutonomyDialLevel, 'access.autonomy.stepwise' | 'access.autonomy.guided' | 'access.autonomy.autonomous'> = {
  stepwise: 'access.autonomy.stepwise',
  guided: 'access.autonomy.guided',
  autonomous: 'access.autonomy.autonomous',
}

const AUTONOMY_ICONS: Record<AutonomyDialLevel, ReactNode> = {
  stepwise: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <rect x="2.75" y="3.5" width="2" height="9" rx="1" fill="currentColor" />
      <path d="M6.5 4.2C6.5 3.62 7.13 3.26 7.63 3.55L13.1 6.75C13.6 7.04 13.6 7.76 13.1 8.05L7.63 11.25C7.13 11.54 6.5 11.18 6.5 10.6V4.2Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
    </svg>
  ),
  guided: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <circle cx="8" cy="8" r="5.75" stroke="currentColor" strokeWidth="1.35" />
      <path d="M10.4 5.6L8.95 8.95L5.6 10.4L7.05 7.05L10.4 5.6Z" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
    </svg>
  ),
  autonomous: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M9.2 2L4.2 8.7H8L6.8 14L11.8 7.3H8L9.2 2Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
    </svg>
  ),
}

type Translate = ComposerBarProps['t']

function formatLimitsBadge(limits: TurnLimitsSpec | undefined, t: Translate): string {
  if (limits === undefined) return t('access.limits.none')
  const parts: string[] = []
  if (limits.minutes !== undefined) parts.push(t('access.limits.minutesShort', { n: limits.minutes }))
  if (limits.steps !== undefined) parts.push(t('access.limits.stepsShort', { n: limits.steps }))
  if (limits.usd !== undefined) parts.push(t('access.limits.usdShort', { n: limits.usd.toFixed(2) }))
  return parts.length > 0 ? parts.join(' · ') : t('access.limits.none')
}

/* Shield glyphs (design set 1556) over the ui-primitives shield contour:
   check = read-only, pencil = workspace write, exclamation = full access.
   currentColor so the trigger and menu rows tint them with their own text
   color. */

const permissionGlyphs = new Map<string, ReactNode>([
  ['read-only', (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d={SHIELD_OUTLINE_PATH} stroke="currentColor" strokeWidth={SHIELD_OUTLINE_STROKE} strokeLinejoin="round" />
      <path d="M12.1654 5.7552L8.9447 9.41475C8.73044 9.65816 8.53628 9.8804 8.35774 10.0423C8.1713 10.2114 7.94235 10.3717 7.64016 10.4254C7.48207 10.4535 7.32 10.4552 7.16151 10.4294C6.85843 10.3801 6.62728 10.2223 6.43836 10.0559C6.25752 9.89653 6.06037 9.67732 5.84264 9.43705L4.72925 8.20897L5.63557 7.38707L6.74897 8.61594C6.98603 8.87755 7.12974 9.03533 7.24673 9.13839C7.31033 9.19443 7.34485 9.21476 7.35823 9.22122C7.38068 9.22484 7.40352 9.22515 7.42593 9.22122C7.40522 9.22502 7.42893 9.23294 7.53583 9.136C7.65132 9.03126 7.79316 8.87139 8.02643 8.60638L11.2479 4.94763L12.1654 5.7552Z" fill="currentColor" />
    </svg>
  )],
  ['workspace-write', (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M8.08887 0.251709C8.20479 0.23085 8.32486 0.241168 8.43652 0.282959L15.0215 2.75171C15.2787 2.84819 15.4492 3.09414 15.4492 3.3689V7.0105C15.4492 7.10986 15.4441 7.2081 15.4414 7.30542C15.0285 7.07175 14.5905 6.87695 14.1309 6.73022V3.82495L8.20508 1.60327L2.2793 3.82495V7.0105C2.27936 9.7171 3.4745 11.5379 5.02734 12.7947C5.01025 12.9942 5 13.1962 5 13.4001C5.00001 13.7617 5.02722 14.1169 5.08008 14.4636C2.91555 13.0393 0.961014 10.752 0.960938 7.0105V3.3689C0.960938 3.09417 1.13146 2.84821 1.38867 2.75171L7.97461 0.282959L8.08887 0.251709Z" fill="currentColor" />
      <path d="M11.3525 5.64688V6.85688H5V5.64688H11.3525Z" fill="currentColor" />
      <path d="M9.5824 8.29376V9.50376H5V8.29376H9.5824Z" fill="currentColor" />
      <path d="M14.6647 15.6852H10.0338C10.3878 15.3751 10.7567 15.0517 11.0772 14.7706C11.2531 14.6164 11.4144 14.4746 11.5511 14.3547H14.6647V15.6852Z" fill="currentColor" />
      <path d="M8.14852 14.1308L7.33925 15.4976C7.22458 15.6912 7.42245 15.9194 7.63037 15.8333L9.09785 15.2254L15.0399 10.0719L14.0905 8.97733L8.14852 14.1308Z" fill="currentColor" />
    </svg>
  )],
  [FULL_ACCESS, (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d={SHIELD_OUTLINE_PATH} stroke="currentColor" strokeWidth={SHIELD_OUTLINE_STROKE} strokeLinejoin="round" />
      <path d="M9.10094 4.5V8.75939H7.59888V4.5H9.10094Z" fill="currentColor" />
      <path d="M9.10094 9.8114V11.5H7.59888V9.8114H9.10094Z" fill="currentColor" />
    </svg>
  )],
])

/** Glyph for a permission option value; host-configured names outside the design set get none. */
function permissionGlyph(value: string): ReactNode | undefined {
  return permissionGlyphs.get(value)
}

/**
 * Display transform: built-in machine names render as locale product labels;
 * non-kebab host-configured names pass through.
 */
function displayName(name: string): string {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) return name
  return name.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}

const BUILT_IN_PERMISSION_NAMES = new Map<string, string>([
  ['read-only', en['access.preset.readOnly']],
  ['workspace-write', en['access.preset.workspaceWrite']],
  [FULL_ACCESS, en['access.preset.fullAccess']],
])

function permissionLabel(
  value: string,
  name: string,
  t: ComposerBarProps['t'],
): string {
  const builtInName = BUILT_IN_PERMISSION_NAMES.get(value)
  if (builtInName !== undefined && (name === value || name === builtInName)) {
    if (value === 'read-only') return t('access.preset.readOnly')
    if (value === 'workspace-write') return t('access.preset.workspaceWrite')
    if (value === FULL_ACCESS) return t('access.preset.fullAccess')
  }
  return displayName(name)
}

export interface PermissionSelectProps {
  value: PermissionSelectValue | undefined
  /** Directories this session may read outside the workspace without asking. */
  grants: readonly string[]
  locked: boolean
  command: (line: string) => Promise<boolean>
  /** The owning bar's locale seat, passed down as a plain prop. */
  t: ComposerBarProps['t']
}

export function PermissionSelect({ value, grants, locked, command, t }: PermissionSelectProps) {
  const [pick, setPick] = useState<string | null>(null)
  const [autonomyPick, setAutonomyPick] = useState<AutonomyDialLevel | null>(null)
  const [limitsBusy, setLimitsBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [autonomyOpen, setAutonomyOpen] = useState(false)
  const [grantsOpen, setGrantsOpen] = useState(false)
  const [confirmation, setConfirmation] = useState<string | null>(null)
  const [acknowledged, setAcknowledged] = useState(false)
  const [limitsOpen, setLimitsOpen] = useState(false)
  const [minutesDraft, setMinutesDraft] = useState('')
  const [stepsDraft, setStepsDraft] = useState('')
  const [usdDraft, setUsdDraft] = useState('')
  const [warnDraft, setWarnDraft] = useState('')
  const [limitsError, setLimitsError] = useState<string | null>(null)

  const pendingValue = pick ?? value?.currentValue
  const pendingAutonomy = autonomyPick ?? value?.autonomy ?? 'guided'
  const busy = pick !== null || autonomyPick !== null || limitsBusy || confirmation !== null
  // Sandbox on = any confined preset; off = Full access. The switch only
  // exists while the host offers the confined preset it switches to.
  const sandboxOn = pendingValue !== FULL_ACCESS
  const hasSandbox = value?.options.some(option => option.value === SANDBOX) ?? false

  const submit = useCallback((id: string): void => {
    setPick(id)
    void command(`/permission ${id}`)
      .catch(() => false)
      .then(() => { setPick(null) })
  }, [command])

  const choose = useCallback((id: string): void => {
    setOpen(false)
    if (id === value?.currentValue) return
    if (id === FULL_ACCESS) {
      setAcknowledged(false)
      setConfirmation(id)
      return
    }
    submit(id)
  }, [submit, value?.currentValue])

  const submitAutonomy = useCallback((level: AutonomyDialLevel): void => {
    setAutonomyOpen(false)
    if (level === (autonomyPick ?? value?.autonomy ?? 'guided')) return
    setAutonomyPick(level)
    void command(`/autonomy ${level}`)
      .catch(() => false)
      .then(() => { setAutonomyPick(null) })
  }, [autonomyPick, command, value?.autonomy])

  const openLimitsModal = useCallback((): void => {
    setAutonomyOpen(false)
    const active = value?.limits
    setMinutesDraft(active?.minutes !== undefined ? String(active.minutes) : '')
    setStepsDraft(active?.steps !== undefined ? String(active.steps) : '')
    setUsdDraft(active?.usd !== undefined ? String(active.usd) : '')
    setWarnDraft(active !== undefined ? String(Math.round(active.warnAt * 100)) : '80')
    setLimitsError(null)
    setLimitsOpen(true)
  }, [value?.limits])

  const submitLimits = useCallback((): void => {
    const parts: string[] = []
    if (minutesDraft.trim() !== '') {
      const n = Number(minutesDraft.trim())
      if (!Number.isFinite(n) || n <= 0) { setLimitsError(t('access.limits.error.minutes')); return }
      parts.push(`minutes=${n}`)
    }
    if (stepsDraft.trim() !== '') {
      const n = Number(stepsDraft.trim())
      if (!Number.isInteger(n) || n < 1) { setLimitsError(t('access.limits.error.steps')); return }
      parts.push(`steps=${n}`)
    }
    if (usdDraft.trim() !== '') {
      const n = Number(usdDraft.trim())
      if (!Number.isFinite(n) || n <= 0) { setLimitsError(t('access.limits.error.usd')); return }
      parts.push(`usd=${n}`)
    }
    if (parts.length === 0) {
      setLimitsError(t('access.limits.error.empty'))
      return
    }
    if (warnDraft.trim() !== '') {
      const w = Number(warnDraft.trim())
      if (!Number.isFinite(w) || w < 50 || w > 95) { setLimitsError(t('access.limits.error.warnAt')); return }
      parts.push(`warn=${Math.round(w)}`)
    }
    setLimitsError(null)
    setLimitsBusy(true)
    setLimitsOpen(false)
    void command(`/limits ${parts.join(' ')}`)
      .catch(() => false)
      .then(() => { setLimitsBusy(false) })
  }, [command, minutesDraft, stepsDraft, t, usdDraft, warnDraft])

  const clearLimits = useCallback((): void => {
    setLimitsBusy(true)
    setLimitsOpen(false)
    void command('/limits clear')
      .catch(() => false)
      .then(() => { setLimitsBusy(false) })
  }, [command])

  const toggleSandbox = useCallback((): void => {
    choose(sandboxOn ? FULL_ACCESS : SANDBOX)
  }, [choose, sandboxOn])

  const cycleAccess = useCallback((): void => {
    const presets = value?.options.filter(option => option.value !== 'custom') ?? []
    if (presets.length === 0) return
    const index = presets.findIndex(option => option.value === pendingValue)
    const next = presets[(index + 1) % presets.length]
    /* v8 ignore next -- presets is non-empty, so the modulo index is in range. */
    if (next === undefined) return
    choose(next.value)
  }, [choose, pendingValue, value?.options])

  useEffect(() => {
    if (!locked && value !== undefined) return
    setOpen(false)
    setAutonomyOpen(false)
    setGrantsOpen(false)
    setLimitsOpen(false)
    setAcknowledged(false)
    setConfirmation(null)
  }, [locked, value])

  useEffect(() => {
    if (value === undefined) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.repeat || event.shiftKey) return
      if (!(event.ctrlKey || event.metaKey) || !event.altKey) return
      if (locked || busy) return
      if (document.querySelector('[role="dialog"]') !== null) return
      const key = event.key.toLowerCase()
      if (key === 's' && hasSandbox) {
        event.preventDefault()
        toggleSandbox()
      } else if (key === 'm') {
        event.preventDefault()
        cycleAccess()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [busy, cycleAccess, hasSandbox, locked, sandboxOn, toggleSandbox, value])

  if (value === undefined) return null

  const currentValue = pick ?? value.currentValue
  const current = value.options.find(option => option.value === currentValue)
  const currentLabel = current === undefined
    ? permissionLabel(currentValue, currentValue, t)
    : permissionLabel(current.value, current.name, t)
  // The chip tints itself by confinement, not by preset name: Full access is
  // the unconfined state, every other preset runs inside the sandbox.
  const accessState = sandboxOn ? 'sandboxed' : 'full-access'

  const items: MenuEntry[] = value.options
    .filter(o => o.value !== 'custom')
    .map((option) => {
      const icon = permissionGlyph(option.value)
      return {
        id: option.value,
        label: permissionLabel(option.value, option.name, t),
        ...icon === undefined ? {} : { icon },
      }
    })

  const currentAutonomy = pendingAutonomy
  const currentAutonomyLabel = t(AUTONOMY_LABELS[currentAutonomy])
  const limitsBadge = formatLimitsBadge(value.limits, t)

  const accessFooter: MenuEntry[] = hasSandbox
    ? [{
      id: SANDBOX_ROW,
      disabled: locked || busy,
      label: (
        <span className={css.sandboxRow}>
          <span className={css.sandboxLabel}>{t('input.sandbox')}</span>
          <span
            role="switch"
            aria-checked={sandboxOn}
            aria-label={t('input.sandbox')}
            aria-keyshortcuts="Control+Alt+S Meta+Alt+S"
            title={`${t(sandboxOn ? 'input.sandboxOn' : 'input.sandboxOff')} · ${t('input.sandboxShortcut')}`}
            className={clsx(css.sandboxTrack, sandboxOn && css.sandboxOn)}
          >
            <span className={css.sandboxThumb} />
          </span>
        </span>
      ),
    } satisfies MenuEntry]
    : []

  const autonomyItems: MenuEntry[] = AUTONOMY_LEVELS.map((level): MenuEntry => ({
    id: `${AUTONOMY_PREFIX}${level}`,
    disabled: locked || busy,
    icon: AUTONOMY_ICONS[level],
    label: t(AUTONOMY_LABELS[level]),
  }))

  const autonomyFooter: MenuEntry[] = [
    { type: 'separator', id: '__limits_sep' },
    {
      id: LIMITS_ROW,
      disabled: locked || busy,
      label: (
        <span className={css.limitsRow}>
          <span>{t('access.limits.menu')}</span>
          <span className={css.limitsValue}>{limitsBadge}</span>
        </span>
      ),
    },
  ]

  const grantItems: MenuEntry[] = [
    { type: 'label', id: 'approved-folders', text: t('access.grants.title') },
    ...grants.map(directory => ({
      id: directory,
      danger: true,
      icon: <IconTrashOutline16 />,
      label: (
        <span className={css.grantRow}>
          <span className={css.grantPath}>{directory}</span>
          <span className={css.grantRevoke}>{t('access.grants.revoke')}</span>
        </span>
      ),
    })),
  ]

  const revokeGrant = (directory: string): void => {
    setGrantsOpen(false)
    void command(`/sandbox revoke ${directory}`).catch(() => false)
  }

  const closeConfirmation = (): void => {
    setAcknowledged(false)
    setConfirmation(null)
  }

  const confirmFullAccess = (): void => {
    if (locked || !acknowledged || confirmation === null) return
    const id = confirmation
    closeConfirmation()
    submit(id)
  }

  return (
    <>
      <Menu
        open={open}
        items={items}
        selectedId={currentValue}
        footer={accessFooter}
        onSelect={(id) => {
          if (id === SANDBOX_ROW) { toggleSandbox(); return }
          choose(id)
        }}
        onClose={() => { setOpen(false) }}
        side="top"
        portal
        autoFocus
        anchor={
          <button
            type="button"
            className={css.trigger}
            data-access={accessState}
            data-preset={currentValue}
            aria-label={t('input.accessMode', { name: currentLabel })}
            aria-keyshortcuts="Control+Alt+M Meta+Alt+M"
            title={[currentLabel, current?.description, t('input.accessShortcut')].filter(Boolean).join(' · ')}
            disabled={locked || busy}
            onClick={() => {
              setGrantsOpen(false)
              setAutonomyOpen(false)
              setOpen(!open)
            }}
          >
            {permissionGlyph(currentValue) !== undefined
              ? <span className={css.triggerIcon} aria-hidden>{permissionGlyph(currentValue)}</span>
              : <span className={css.triggerLabel}>{currentLabel}</span>}
            <span className={clsx(css.chevron, open && css.chevronOpen)} aria-hidden>
              <IconChevronDownOutline14 />
            </span>
          </button>
        }
      />
      <Menu
        open={autonomyOpen}
        items={autonomyItems}
        selectedId={`${AUTONOMY_PREFIX}${currentAutonomy}`}
        footer={autonomyFooter}
        onSelect={(id) => {
          if (id === LIMITS_ROW) { openLimitsModal(); return }
          if (id.startsWith(AUTONOMY_PREFIX)) {
            submitAutonomy(id.slice(AUTONOMY_PREFIX.length) as AutonomyDialLevel)
          }
        }}
        onClose={() => { setAutonomyOpen(false) }}
        side="top"
        portal
        autoFocus
        anchor={
          <button
            type="button"
            className={css.trigger}
            data-autonomy={currentAutonomy}
            aria-label={`${t('access.autonomy.heading')}: ${currentAutonomyLabel}`}
            title={`${t('access.autonomy.heading')}: ${currentAutonomyLabel} · ${limitsBadge}`}
            disabled={locked || busy}
            onClick={() => {
              setGrantsOpen(false)
              setOpen(false)
              setAutonomyOpen(!autonomyOpen)
            }}
          >
            <span className={css.triggerIcon} aria-hidden>{AUTONOMY_ICONS[currentAutonomy]}</span>
            <span className={clsx(css.chevron, autonomyOpen && css.chevronOpen)} aria-hidden>
              <IconChevronDownOutline14 />
            </span>
          </button>
        }
      />
      {grants.length > 0 && (
        <Menu
          open={grantsOpen}
          items={grantItems}
          onSelect={revokeGrant}
          onClose={() => { setGrantsOpen(false) }}
          side="top"
          portal
          anchor={
            <button
              type="button"
              className={css.grants}
              aria-label={t('access.grants.open', { count: grants.length })}
              title={t('access.grants.open', { count: grants.length })}
              disabled={locked || busy}
              onClick={() => {
                setOpen(false)
                setGrantsOpen(!grantsOpen)
              }}
            >
              <span className={css.grantsIcon} aria-hidden>
                <IconFolderOpenOutline16 />
              </span>
              <span className={css.grantsCount}>{grants.length}</span>
            </button>
          }
        />
      )}
      <RiskConfirmation
        open={confirmation !== null}
        title={t('access.confirm.title')}
        description={t('access.confirm.description')}
        acknowledgeLabel={t('access.confirm.acknowledge')}
        cancelLabel={t('access.confirm.cancel')}
        closeLabel={t('close')}
        confirmLabel={t('access.confirm.enable')}
        acknowledged={acknowledged}
        disabled={locked}
        onAcknowledgedChange={setAcknowledged}
        onCancel={closeConfirmation}
        onConfirm={confirmFullAccess}
      />
      <Modal
        open={limitsOpen}
        onClose={() => { setLimitsOpen(false) }}
        title={t('access.limits.title')}
        closeLabel={t('access.limits.close')}
        description={t('access.limits.description')}
        footer={(
          <div className={css.limitsFooter}>
            {value.limits !== undefined && (
              <Button type="button" variant="outline" size="sm" onClick={clearLimits} disabled={locked || busy}>
                {t('access.limits.clear')}
              </Button>
            )}
            <div className={css.limitsActions}>
              <Button type="button" variant="outline" size="sm" onClick={() => { setLimitsOpen(false) }}>
                {t('access.limits.cancel')}
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={submitLimits} disabled={locked || busy}>
                {t('access.limits.apply')}
              </Button>
            </div>
          </div>
        )}
      >
        <form
          id="ta-limits-form"
          className={css.limitsForm}
          noValidate
          onSubmit={(e: FormEvent) => { e.preventDefault(); submitLimits() }}
        >
          <div className={css.limitsGrid}>
            <label className={css.limitField}>
              <span className={css.limitLabel}>{t('access.limits.minutes')}</span>
              <input
                type="number"
                min="0.1"
                step="any"
                className={css.limitInput}
                value={minutesDraft}
                placeholder={t('access.limits.minutesPlaceholder')}
                onChange={(e) => { setMinutesDraft(e.target.value) }}
              />
            </label>
            <label className={css.limitField}>
              <span className={css.limitLabel}>{t('access.limits.steps')}</span>
              <input
                type="number"
                min="1"
                step="1"
                className={css.limitInput}
                value={stepsDraft}
                placeholder={t('access.limits.stepsPlaceholder')}
                onChange={(e) => { setStepsDraft(e.target.value) }}
              />
            </label>
            <label className={css.limitField}>
              <span className={css.limitLabel}>{t('access.limits.usd')}</span>
              <input
                type="number"
                min="0.01"
                step="any"
                className={css.limitInput}
                value={usdDraft}
                placeholder={t('access.limits.usdPlaceholder')}
                onChange={(e) => { setUsdDraft(e.target.value) }}
              />
            </label>
            <label className={css.limitField}>
              <span className={css.limitLabel}>{t('access.limits.warnAt')}</span>
              <input
                type="number"
                min="50"
                max="95"
                step="1"
                className={css.limitInput}
                value={warnDraft}
                placeholder={t('access.limits.warnPlaceholder')}
                onChange={(e) => { setWarnDraft(e.target.value) }}
              />
            </label>
          </div>
          {limitsError !== null && (
            <div className={css.limitsError} role="alert">{limitsError}</div>
          )}
        </form>
      </Modal>
    </>
  )
}
