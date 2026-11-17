import type { ReactNode } from 'react'
import { TraceGlyph } from '@eddym06/traceagent-client-ui-primitives'
import type { TranslateNS } from '@eddym06/traceagent-client-ui-slots'
import type { NS } from '../locales.ts'
import css from './MobileHeader.module.css'

/** Connection state the header names under the title; undefined before the first outcome. */
export type MobileConnection = 'connected' | 'connecting' | 'disconnected' | undefined

/** Props of {@link MobileHeader}. */
export interface MobileHeaderProps {
  /** Session title. */
  readonly title: string
  readonly connection: MobileConnection
  /** The agent is working: the glyph animates. */
  readonly running: boolean
  /** Phone-only controls rendered at the right edge (the Background chip). */
  readonly trailing: ReactNode
  readonly t: TranslateNS<typeof NS>
}

/**
 * The phone's session bar: brand glyph, title with connection state, and the trailing controls. The
 * sessions-menu button is drawn by the app frame over the bar's left edge, which the left padding clears.
 * @param props - title, connection, activity and the trailing slot content.
 * @returns the bar.
 */
export function MobileHeader({ title, connection, running, trailing, t }: MobileHeaderProps) {
  return (
    <div className={css.bar} data-mobile-header>
      <div className={css.brand}>
        <TraceGlyph {...running ? { mode: 'loader' as const } : {}} size={34} className={css.glyph} />
        <div className={css.names}>
          <b className={css.title}>{title}</b>
          {connection !== undefined && (
            <span className={css.sub} data-connection={connection}>
              <i className={css.dot} aria-hidden="true" />
              {t(`mobile.connection.${connection}`)}
            </span>
          )}
        </div>
      </div>
      {trailing}
    </div>
  )
}
