// The composer remains in ConversationRoot so switching out of the blank-draft
// phase does not remount its textarea.

import type { ReactNode, RefObject } from 'react'
import {
  IconChevronDownOutline14, IconFolderClose16, IconFolderOpen16, TraceGlyph,
} from '@eddym06/traceagent-client-ui-primitives'
import { workspaceTitleOf } from '@eddym06/traceagent-util-workspace-path'
import type { ConversationSlotProps } from '../contract/slots.ts'
import css from './HeroShell.module.css'

/** The owner's locale seat type, passed to hero chrome as a plain prop. */
type HeroTranslate = ConversationSlotProps['t']

/**
 * Basename label for the workspace chip (the shared derivation);
 * separator-only paths echo the raw cwd.
 * @param cwd - workspace directory path (non-empty).
 * @returns chip label.
 */
export function workspaceLabel(cwd: string): string {
  const base = workspaceTitleOf(cwd)
  return base !== '' ? base : cwd
}

/**
 * The workspace chip (folder + label + chevron), always interactive: before
 * the first message the workspace stays switchable — picking another one
 * moves the New Session flow to that workspace's blank session. Without a
 * label the chip renders its placeholder state: closed folder + the
 * "Choose workspace" call to action.
 * @param props.label - chip label (see {@link workspaceLabel}); omitted → placeholder.
 * @param props.menuOpen - menu expansion echo.
 * @param props.onClick - menu toggle.
 * @returns the chip button element.
 */
export function WorkspaceChip({ buttonRef, label, menuOpen = false, onClick, t }: {
  buttonRef?: RefObject<HTMLButtonElement>
  label?: string | undefined
  menuOpen?: boolean
  onClick?: () => void
  t: HeroTranslate
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={css.workspace}
      aria-label={t('hero.chooseWorkspace')}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      // The chip sits inside the composer card, which opens the picker on its
      // own click while no Workspace is chosen; stopping here keeps one click
      // = one toggle.
      onClick={(event) => {
        event.stopPropagation()
        onClick?.()
      }}
    >
      {label === undefined
        ? <IconFolderClose16 className={css.folder} size={16} />
        : <IconFolderOpen16 className={css.folder} size={16} />}
      <span className={css.workspaceLabel}>{label ?? t('hero.chooseWorkspace')}</span>
      <IconChevronDownOutline14 className={css.chevron} size={12} />
    </button>
  )
}

/** Hero chrome props. The Workspace selector rides the composer's left controls, not here. */
export interface HeroShellProps {
  /** The owner's locale seat, passed down as a plain prop. */
  t: HeroTranslate
  /** Authorized renderer for the hero brand-mark slot. */
  renderSlot: ConversationSlotProps['renderSlot']
  /** True while the draft has text: the headline rises and fades away so the composer leads. */
  typing?: boolean | undefined
  /** Overlay content after the stack (modals). */
  children?: ReactNode
}

/**
 * Render the hero chrome (headline only; no composer, no workspace row).
 * @param props - see {@link HeroShellProps}.
 * @returns the centered hero element tree.
 */
export function HeroShell({ t, renderSlot, typing = false, children }: HeroShellProps) {
  return (
    <div className={css.root}>
      <div className={css.stack}>
        <div className={css.headline} data-typing={typing || undefined} aria-hidden={typing || undefined}>
          {/* TraceAgent glyph leading the headline, with a 10px gap; it draws itself once when the hero appears. */}
          <span className={css.brandMark}>
            {renderSlot('conversation.hero.brand.mark', { size: 34, className: css.brandMark }, {
              fallback: <TraceGlyph mode="logo" then="beam" size={88} className={css.brandMark} />,
            })}
          </span>
          <span className={css.titleGroup}>
            {/* Own element: keeps the headline text addressable apart from the badge. */}
            <span>{t('hero.headline')}</span>
            <span className={css.previewBadge}>{t('hero.preview')}</span>
          </span>
        </div>
        <div className={css.body}>
          {/* The composer remains mounted outside this component. */}
        </div>
      </div>
      {children}
    </div>
  )
}

/** Starter prompts offered under the hero composer, in display order. */
const SUGGESTIONS = ['explore', 'fix', 'tests', 'review'] as const

/**
 * Starter-prompt chips under the hero composer. Picking one writes its full
 * prompt into the draft; nothing is sent until the user submits.
 * @param props.t - the owner's locale seat.
 * @param props.onPick - receives the localized prompt text of the chosen chip.
 * @returns the chip row.
 */
export function HeroSuggestions({ t, onPick }: { t: HeroTranslate; onPick: (prompt: string) => void }) {
  return (
    <div className={css.suggestions} role="group" aria-label={t('hero.suggestions')} data-hero-suggestions>
      {SUGGESTIONS.map(id => (
        <button
          key={id}
          type="button"
          className={css.suggestion}
          onClick={() => { onPick(t(`hero.suggestion.${id}.prompt`)) }}
        >
          {t(`hero.suggestion.${id}`)}
        </button>
      ))}
    </div>
  )
}
