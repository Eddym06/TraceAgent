/** General Settings row: which browser the agent drives. Read-only; it says what is running, or what will. */
import { useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './BrowserProfileRow.module.css'

type Engine = { readonly via: 'custom' | 'playwright' | 'chrome' | 'msedge'; readonly version?: string } | null | 'unreadable'

/** Where the Host reports the engine; the same app origin as the viewer. */
export const ENGINE_URL = '/_ta/browser/engine'

export type BrowserEngineRowProps = PropsRuntime<'settings.general.item'> & PropsLocale<'sidebarBrowser'>

/**
 * Render the agent-browser engine line.
 * @param props - composed Settings slot props.
 * @returns the row.
 */
export function BrowserEngineRow({ t }: BrowserEngineRowProps) {
  const [engine, setEngine] = useState<Engine | undefined>(undefined)
  useEffect(() => {
    let live = true
    fetch(ENGINE_URL).then(
      async response => (response.ok ? await response.json() as Engine : 'unreadable' as const),
    ).then(
      (value) => { if (live) setEngine(value) },
      () => { if (live) setEngine('unreadable') },
    )
    return () => { live = false }
  }, [])

  const name = engine === null || engine === undefined || engine === 'unreadable' ? undefined : {
    custom: t('settings.engine.custom'),
    playwright: 'Chromium (Playwright)',
    chrome: 'Google Chrome',
    msedge: 'Microsoft Edge',
  }[engine.via]
  const description = engine === undefined ? t('settings.engine.loading')
    : engine === 'unreadable' ? t('settings.engine.unreadable')
      : engine === null ? t('settings.engine.idle')
        : t('settings.engine.running', { name: name ?? '', version: engine.version ?? '' })
  return (
    <div className={css.row}>
      <div className={css.rowText}>
        <div className={css.title}>{t('settings.engine.title')}</div>
        <div className={css.desc}>{description}</div>
      </div>
    </div>
  )
}
