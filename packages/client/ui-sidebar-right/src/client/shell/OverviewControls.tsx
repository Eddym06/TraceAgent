/**
 * The header's corner control: the Restart-to-Update pill (when an update is
 * available) plus the toggle that opens and collapses the right Sidebar panel.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { IconPanelLeftOutline16, Tooltip } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime, PropsStore } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '../contract/slots.ts'
import type { createSidebarRightStore } from '../stores.ts'
import css from './OverviewControls.module.css'

/** The control's props: the header corner seat, the shared store, and copy. */
export type OverviewControlsProps =
  & PropsRuntime<'conversation.session.header.corner'>
  & PropsStore<ReturnType<typeof createSidebarRightStore>>
  & PropsLocale<'sidebarRight'>

const POLL_INTERVAL_MS = 60_000

/**
 * The sidebar toggle and, when an update is ready, the blue Restart-to-Update button.
 * @param props - the corner seat's runtime currency, store, and copy.
 * @returns the corner controls.
 */
export function OverviewControls({ sessionId, useStore, actions, t }: OverviewControlsProps): ReactNode {
  // A session with no surface yet is collapsed: the panel seat materializes the
  // surface on its own mount, and until then there is nothing expanded.
  const expanded = useStore(state => state.bySession[sessionId]?.layout.expanded ?? false)
  const [updateAvailable, setUpdateAvailable] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [applyFailure, setApplyFailure] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const check = () => {
      void fetch('/_ta/updater', { headers: { accept: 'application/json' } })
        .then(async res => (res.ok ? ((await res.json()) as { check?: { available?: boolean } | null }) : null))
        .then((payload) => {
          if (active && payload?.check) {
            setUpdateAvailable(Boolean(payload.check.available))
          }
        })
        .catch(() => {
          // Isolated unit tests without /_ta/updater keep the button hidden.
        })
    }
    check()
    const timer = window.setInterval(check, POLL_INTERVAL_MS)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  const handleRestartToUpdate = useCallback(async () => {
    if (updating) return
    setUpdating(true)
    setApplyFailure(null)
    let message: string | undefined
    try {
      const res = await fetch('/_ta/updater', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'apply' }),
      })
      const payload = await res.json().catch(() => null) as { apply?: { updated?: boolean; message?: string } | null } | null
      // The host answers 200 for an update that did not apply (dirty worktree, failed
      // rebuild); reloading then would only show the same button again.
      if (res.ok && payload?.apply?.updated === true) {
        window.location.reload()
        return
      }
      message = payload?.apply?.message
    } catch {
      // Fall through to reset busy state on network failure.
    }
    setApplyFailure(message ?? t('update.failed'))
    setUpdating(false)
  }, [updating, t])

  return (
    <div className={css.root}>
      {updateAvailable ? (
        <button
          type="button"
          className={css.updateBtn}
          disabled={updating}
          title={applyFailure ?? undefined}
          data-failed={applyFailure === null ? undefined : 'true'}
          data-testid="restart-to-update-btn"
          onClick={() => { void handleRestartToUpdate() }}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M13.5 8a5.5 5.5 0 1 1-1.4-3.66M13.5 2.5v2.75h-2.75"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>
            {updating ? t('update.restarting') : applyFailure === null ? t('update.restart') : t('update.failed')}
          </span>
        </button>
      ) : null}
      <Tooltip label={t('chrome.toggle')} side="bottom" delayMs={500}>
        <button
          type="button"
          className={clsx(css.button, expanded && css.buttonActive)}
          aria-label={t(expanded ? 'chrome.collapseAria' : 'chrome.expandAria')}
          aria-pressed={expanded}
          data-sidebar-right-expand
          onClick={() => { actions.setExpanded(sessionId, !expanded) }}
        >
          <IconPanelLeftOutline16 className={css.mirrored} />
        </button>
      </Tooltip>
    </div>
  )
}
