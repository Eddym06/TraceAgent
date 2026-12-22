import { useState, type ReactNode } from 'react'
import {
  IconCheckOutline16, IconCopyOutline16, IconLinkOutline16, writeClipboard,
} from '@eddym06/traceagent-client-ui-primitives'
import { PairingQr } from './PairingQr.tsx'
import css from './RemoteAccessAction.module.css'
import type { Translate } from './RemoteAccessAction.tsx'

/** The copyable pairing link with its copy button. */
function LinkRow({ link, t }: { link: string; t: Translate }): ReactNode {
  const [copied, setCopied] = useState(false)
  const onCopy = (): void => {
    if (copied) return
    void writeClipboard(link).then((ok) => {
      if (!ok) return
      setCopied(true)
      window.setTimeout(() => { setCopied(false) }, 1200)
    })
  }
  return (
    <div className={css.linkRow}>
      <span className={css.linkIcon}><IconLinkOutline16 /></span>
      <code className={css.linkText} title={link}>{link}</code>
      <button type="button" className={css.copy} data-copied={copied || undefined} onClick={onCopy}>
        <span className={css.copyGlyph} aria-hidden="true">
          <span className={css.copyIdle}><IconCopyOutline16 size={14} /></span>
          <span className={css.copyDone}><IconCheckOutline16 size={14} /></span>
        </span>
        <span>{copied ? t('copied') : t('copy')}</span>
      </button>
    </div>
  )
}

/**
 * A freshly created link as the thing to scan, with the text form under it.
 * @param props - the link, a note about how long it lasts, and the translator.
 * @returns the QR plate, the link row, and the warnings.
 */
export function PairingLink({ link, note, t }: { link: string; note: string; t: Translate }): ReactNode {
  return (
    <div className={css.pairing}>
      <div className={css.qrFrame}>
        <PairingQr url={link} label={t('qrLabel')} />
      </div>
      <p className={css.scanHint}>{t('linkLabel')}</p>
      <LinkRow link={link} t={t} />
      <p className={css.hint}>{note}</p>
      <p className={css.hint}>{t('linkHint')}</p>
    </div>
  )
}
