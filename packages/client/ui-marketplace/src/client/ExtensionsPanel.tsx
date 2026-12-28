import type { ReactNode } from 'react'
import { IconExtensionsOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './Marketplace.module.css'

/** Full props of the page. */
export type ExtensionsPanelProps = PropsRuntime<'main'> & PropsLocale<'marketplace'>

/**
 * The Extensions page, which has no content yet.
 * @param props - composed slot props.
 * @returns the empty page.
 */
export function ExtensionsPanel({ t }: ExtensionsPanelProps): ReactNode {
  return (
    <div className={css.page}>
      <div className={css.blank}>
        <span className={css.headIcon} aria-hidden="true"><IconExtensionsOutline16 size={22} /></span>
        <h1>{t('extensions')}</h1>
        <p>{t('extensionsEmpty')}</p>
        <p className={css.quiet}>{t('extensionsHint')}</p>
      </div>
    </div>
  )
}
