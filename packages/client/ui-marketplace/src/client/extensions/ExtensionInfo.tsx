import type { ReactNode } from 'react'
import type { ExtensionView } from '@eddym06/traceagent-api-remotes/client'
import { IconCloseOutline16, Modal } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale } from '@eddym06/traceagent-client-ui-slots'
import css from '../Marketplace.module.css'
import { Agent3DLogo } from './Agent3DLogo.tsx'

/** Its repository, with the source, the manual, and the licence. */
const SITE = 'https://github.com/Eddym06/Agent3D'

/** Bytes in the unit that installers are described with. */
const MEGABYTE = 1_000_000

/**
 * What Agent3D does, what installing it means, and where the user's work goes.
 * @param props - the extension and the way out.
 * @returns the dialog.
 */
export function ExtensionInfo({ view, onClose, t }: {
  view: ExtensionView | undefined
  onClose: () => void
  t: PropsLocale<'marketplace'>['t']
}): ReactNode {
  const installer = view?.installer
  return (
    <Modal open headless title={t('ext.name')} onClose={onClose} className={css.island}>
      <header className={css.islandHead}>
        <Agent3DLogo size={56} />
        <div className={css.islandTitle}>
          <h2>{t('ext.name')}</h2>
          {view !== undefined && view.version !== '' && <p className={css.quiet}>{t('ext.version', { version: view.version })}</p>}
        </div>
        <button type="button" className={css.close} aria-label={t('close')} onClick={onClose}><IconCloseOutline16 size={14} /></button>
      </header>
      <div className={css.islandBody}>
        <section>
          <h3>{t('about')}</h3>
          <ul className={css.facts}>
            <li>{t('ext.does.design')}</li>
            <li>{t('ext.does.check')}</li>
            <li>{t('ext.does.make')}</li>
            <li>{t('ext.does.watch')}</li>
          </ul>
        </section>
        <section>
          <h3>{t('ext.installing')}</h3>
          <ul className={css.facts}>
            {installer?.state === 'ready' && (
              <li>{t('ext.installing.download', { version: installer.version, size: Math.ceil(installer.bytes / MEGABYTE) })}</li>
            )}
            <li>{t('ext.installing.space')}</li>
            <li>{t('ext.installing.user')}</li>
            <li>{t('ext.installing.check')}</li>
            <li>{t('ext.installing.remove')}</li>
          </ul>
        </section>
        <section>
          <h3>{t('privacy')}</h3>
          <ul className={css.facts}>
            <li>{t('ext.privacy.local')}</li>
            <li>{t('ext.privacy.model')}</li>
            <li>{t('ext.privacy.asks')}</li>
          </ul>
        </section>
        <section>
          <h3>{t('ext.license')}</h3>
          <p>{t('ext.license.text')}</p>
        </section>
      </div>
      <footer className={css.islandFoot}>
        <a className={css.link} href={SITE} target="_blank" rel="noreferrer">{t('ext.site')}</a>
      </footer>
    </Modal>
  )
}
