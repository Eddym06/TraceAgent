/** The right-Sidebar tab that shows the screen of Agent3D beside the chat. */

import { useState, type ReactNode } from 'react'
import { Button } from '@eddym06/traceagent-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { Agent3DLogo } from './Agent3DLogo.tsx'
import type { ExtensionsState } from './source.ts'
import css from './Workbench.module.css'

/** Registration-side facts and actions of the tab. */
export interface WorkbenchInjected {
  hooks: {
    /** The extensions as last described. */
    extensions: HostObservable<ExtensionsState>
  }
  /** Whether this page runs on the computer where Agent3D does; its screen has no address anywhere else. */
  local: boolean
  /** Open the program. */
  open: () => Promise<void>
  /** Go to the Extensions page. */
  showExtensions: () => void
  /** Show the screen in a window of its own. */
  enlarge: (address: string) => void
}

/** Full props of the tab body. */
export type WorkbenchProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'marketplace'> & InjectFace<WorkbenchInjected>

/** What the embedded screen may do: work as in a window of its own, without leaving the tab. */
const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-pointer-lock allow-popups allow-popups-to-escape-sandbox'

/**
 * The workbench tab.
 * @param props - composed slot props.
 * @returns the program's screen, or how to get to it.
 */
export function Workbench({ useExtensions, local, open, showExtensions, enlarge, t }: WorkbenchProps): ReactNode {
  const view = useExtensions(state => state.agent3d)
  const [refusal, setRefusal] = useState('')
  if (view === undefined) return <div className={css.root} />
  const { address, project, activity, installed, problem } = view
  if (local && address !== '') {
    return (
      <div className={css.root}>
        <header className={css.head}>
          <Agent3DLogo size={18} />
          <strong>{t('ext.name')}</strong>
          <span className={css.project}>{project}</span>
          <button type="button" className={css.enlarge} onClick={() => { enlarge(address) }}>{t('ext.enlarge')}</button>
        </header>
        <iframe className={css.frame} src={address} title={t('ext.frame')} sandbox={SANDBOX} allow="fullscreen; clipboard-write" />
      </div>
    )
  }
  const message = !local ? 'ext.remote'
    : activity !== null ? `ext.phase.${activity.phase}` as const
      : problem !== null ? `ext.problem.${problem.code}` as const
        : installed ? 'ext.closed' : 'ext.absent'
  return (
    <div className={css.root}>
      <div className={css.empty}>
        <Agent3DLogo size={44} />
        <p role="status">{t(message, { percent: activity?.percent ?? 0 })}</p>
        {refusal !== '' && <p role="alert">{refusal}</p>}
        {local && activity === null && (installed
          ? (
            <Button
              variant="primary"
              onClick={() => { open().catch((error: unknown) => { setRefusal(error instanceof Error ? error.message : String(error)) }) }}
            >
              {t('ext.open')}
            </Button>
          )
          : <Button variant="outline" onClick={showExtensions}>{t('ext.goTo')}</Button>)}
      </div>
    </div>
  )
}

/**
 * The tab's title: the mark before the name.
 * @param props - the tab information hook.
 * @returns the title as the chip shows it.
 */
export function WorkbenchTitle({ useTabInfo }: PropsRuntime<'sidebar.right.pane.tab.title'>): ReactNode {
  const { tab } = useTabInfo()
  return <><Agent3DLogo size={16} className={css.titleIcon} />{tab.title}</>
}
