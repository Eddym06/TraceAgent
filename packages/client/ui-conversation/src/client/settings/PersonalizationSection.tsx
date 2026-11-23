/** Settings tab for visual personalization (working Stop button animation presets). */
import clsx from 'clsx'
import type { SnapshotStore } from '@eddym06/traceagent-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { SEND_BUTTON_ANIMATIONS, type SendButtonAnimation } from '../../submission-settings.ts'
import type { ConversationKey } from '../locales.ts'
import { WorkingButtonContent } from '../skeleton/WorkingButtonContent.tsx'
import inputCss from '../skeleton/InputBar.module.css'
import css from './PersonalizationSection.module.css'

/** Registration-side preference face for Personalization Settings. */
export interface PersonalizationSectionInjected {
  hooks: {
    /** Persisted working Stop button animation bound as useSendButtonAnimation. */
    sendButtonAnimation: SnapshotStore<SendButtonAnimation>
  }
  /** Select a new working Stop button animation style. */
  setSendButtonAnimation: (style: SendButtonAnimation) => void
}

/** Full Settings-section props. */
export type PersonalizationSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'conversation'>
  & InjectFace<PersonalizationSectionInjected>

const LABELS: Record<SendButtonAnimation, ConversationKey> = {
  matrix: 'settings.personalization.sendAnimation.matrix',
  equalizer: 'settings.personalization.sendAnimation.equalizer',
  'double-orbit': 'settings.personalization.sendAnimation.double-orbit',
  prism: 'settings.personalization.sendAnimation.prism',
  fusion: 'settings.personalization.sendAnimation.fusion',
}

/**
 * Render the Personalization Settings section with live previews of all 5
 * working Stop button animation styles.
 * @param props - composed Settings slot props.
 * @returns the personalization section.
 */
export function PersonalizationSection({
  useSendButtonAnimation, setSendButtonAnimation, t,
}: PersonalizationSectionProps) {
  const current = useSendButtonAnimation(value => value)

  return (
    <section className={css.section} aria-label={t('settings.personalization.title')}>
      <div className={css.header}>
        <h3 className={css.title}>{t('settings.personalization.sendAnimation.title')}</h3>
        <p className={css.desc}>{t('settings.personalization.sendAnimation.description')}</p>
      </div>
      <div className={css.grid} role="radiogroup" aria-label={t('settings.personalization.sendAnimation.title')}>
        {SEND_BUTTON_ANIMATIONS.map((style) => {
          const selected = current === style
          return (
            <button
              key={style}
              type="button"
              role="radio"
              aria-checked={selected}
              data-selected={selected || undefined}
              className={css.card}
              onClick={() => { setSendButtonAnimation(style) }}
            >
              <span className={css.label}>{t(LABELS[style])}</span>
              <span className={css.preview} aria-hidden="true">
                <span
                  className={clsx(inputCss.primary, css.btn)}
                  data-working="true"
                  data-working-style={style}
                >
                  <WorkingButtonContent style={style} />
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
