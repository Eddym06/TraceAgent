/**
 * Display preferences row registered into the General section item slot:
 * interface density and contrast, two small segmented choices. They apply to
 * this browser only (see display-preferences.ts), so the row never writes the
 * Host settings document.
 */
import clsx from 'clsx'
import type { PropsLocale, PropsRuntime, PropsStore } from '@eddym06/traceagent-client-ui-slots'
import type { Contrast, Density } from '../display-preferences.ts'
import { CONTRASTS, DENSITIES } from '../display-preferences.ts'
import type { ThemeKey } from './locales.ts'
import type {} from '@eddym06/traceagent-client-ui-settings/client'
import type { createDisplayRowStore } from './settings-store.ts'
import css from './DisplayRow.module.css'

/** Injected business face: the two preference writes. */
export interface DisplayRowInjected {
  /** Choose the interface density. */
  setDensity: (density: Density) => void
  /** Choose the contrast mode. */
  setContrast: (contrast: Contrast) => void
}

/** Full component props: runtime share + store share + locale seat + injected face. */
export type DisplayRowComponentProps =
  PropsRuntime<'settings.general.item'> & PropsStore<ReturnType<typeof createDisplayRowStore>>
  & PropsLocale<'settings.theme'> & DisplayRowInjected

const DENSITY_KEYS: Record<Density, ThemeKey> = {
  compact: 'display.density.compact',
  comfortable: 'display.density.comfortable',
  spacious: 'display.density.spacious',
}

const CONTRAST_KEYS: Record<Contrast, ThemeKey> = {
  system: 'display.contrast.system',
  normal: 'display.contrast.normal',
  high: 'display.contrast.high',
}

/**
 * Render the display preferences row.
 * @param props - composed slot props.
 * @returns the row element tree.
 */
export function DisplayRow({ t, setDensity, setContrast, useStore }: DisplayRowComponentProps) {
  const density = useStore(s => s.density)
  const contrast = useStore(s => s.contrast)
  return (
    <div className={css.group}>
      <div className={css.title}>{t('display.title')}</div>
      <div className={css.description}>{t('display.description')}</div>
      <div className={css.field}>
        <span className={css.label} id="ta-display-density">{t('display.density.title')}</span>
        <div className={css.segmented} role="group" aria-labelledby="ta-display-density">
          {DENSITIES.map(id => (
            <button
              key={id}
              type="button"
              className={clsx(css.option, density === id && css.selected)}
              aria-pressed={density === id}
              onClick={() => { setDensity(id) }}
            >
              {t(DENSITY_KEYS[id])}
            </button>
          ))}
        </div>
      </div>
      <div className={css.field}>
        <span className={css.label} id="ta-display-contrast">{t('display.contrast.title')}</span>
        <div className={css.segmented} role="group" aria-labelledby="ta-display-contrast">
          {CONTRASTS.map(id => (
            <button
              key={id}
              type="button"
              className={clsx(css.option, contrast === id && css.selected)}
              aria-pressed={contrast === id}
              onClick={() => { setContrast(id) }}
            >
              {t(CONTRAST_KEYS[id])}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
