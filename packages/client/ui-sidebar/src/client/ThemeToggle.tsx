/**
 * Light/dark switch for the phone drawer, registered into the sidebar's footer actions. It writes the same
 * preference as the Appearance row in Settings; the desktop sidebar shows nothing here.
 */
import { useSyncExternalStore } from 'react'
import { IconDarkOutline16, IconLightOutline16, useMobilePresentation } from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './ThemeToggle.module.css'

/** Injected business face of the toggle. */
export interface ThemeToggleInjected {
  /** Switch the theme preference to a concrete theme. */
  setTheme: (id: 'light' | 'dark') => void
  /** Whether the resolved active theme is dark (a `system` preference resolved). */
  isDark: () => boolean
  /** Subscribe to theme changes; returns the unsubscriber. */
  subscribe: (listener: () => void) => () => void
}

/** Full props of the drawer's theme toggle. */
export type ThemeToggleProps =
  PropsRuntime<'sidebar.footer.action'> & InjectFace<ThemeToggleInjected> & PropsLocale<'sidebar'>

/**
 * Render the drawer's theme toggle.
 * @param props - footer-action seat props, the theme face and the locale seat.
 * @returns the toggle on phones, null on the desktop presentation.
 */
export function ThemeToggle({ t, setTheme, isDark, subscribe }: ThemeToggleProps) {
  const mobile = useMobilePresentation()
  const dark = useSyncExternalStore(subscribe, isDark, isDark)
  if (!mobile) return null
  const Icon = dark ? IconLightOutline16 : IconDarkOutline16
  return (
    <button type="button" className={css.toggle} onClick={() => { setTheme(dark ? 'light' : 'dark') }}>
      <Icon />
      {dark ? t('theme.toLight') : t('theme.toDark')}
    </button>
  )
}
