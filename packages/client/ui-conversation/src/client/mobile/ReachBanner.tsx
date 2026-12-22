import { useEffect, useState } from 'react'
import type { TranslateNS } from '@eddym06/traceagent-client-ui-slots'
import type { NS } from '../locales.ts'
import type { MobileConnection } from './MobileHeader.tsx'
import css from './ReachBanner.module.css'

/** How long the connection stays down before the phone explains it, so a short drop passes unannounced. */
const QUIET_MS = 4_000

/** Props of {@link ReachBanner}. */
export interface ReachBannerProps {
  readonly connection: MobileConnection
  readonly t: TranslateNS<typeof NS>
}

/**
 * What a phone shows when the computer running the agent stops answering:
 * what to check, and that the page keeps trying by itself.
 * @param props - the connection state and the translator.
 * @returns the banner, or null while connected or briefly disconnected.
 */
export function ReachBanner({ connection, t }: ReachBannerProps) {
  const down = connection === 'connecting' || connection === 'disconnected'
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!down) {
      setLate(false)
      return
    }
    const timer = setTimeout(() => { setLate(true) }, QUIET_MS)
    return () => { clearTimeout(timer) }
  }, [down])
  if (!down || !late) return null
  return (
    <section className={css.banner} role="status" data-reach-banner>
      <b>{t('mobile.reach.title')}</b>
      <span>{t('mobile.reach.body')}</span>
    </section>
  )
}
