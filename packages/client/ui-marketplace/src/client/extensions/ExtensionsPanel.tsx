import { useEffect, useState, type ReactNode } from 'react'
import type { ExtensionView } from '@eddym06/traceagent-api-remotes/client'
import { Button, IconExtensionsOutline16, StateDot } from '@eddym06/traceagent-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import page from '../Marketplace.module.css'
import { Agent3DLogo } from './Agent3DLogo.tsx'
import { ExtensionInfo } from './ExtensionInfo.tsx'
import css from './Extensions.module.css'
import { AGENT3D_PICTURE } from './picture.ts'
import type { ExtensionsState } from './source.ts'

/** Registration-side facts and actions of the page; each action settles once the Host has answered. */
export interface ExtensionsPanelInjected {
  hooks: {
    /** The extensions as last described. */
    extensions: HostObservable<ExtensionsState>
  }
  /** Download the published installer, run it, and connect the program. */
  install: () => Promise<void>
  /** Open the program and connect it. */
  open: () => Promise<void>
  /** Remove the program. */
  uninstall: () => Promise<void>
  /** Take the program away from the agent. */
  disconnect: () => Promise<void>
  /** Stop the download. */
  cancel: () => Promise<void>
  /** Go to the conversation with the program's screen beside it. */
  showWorkbench: () => void
}

/** Full props of the page. */
export type ExtensionsPanelProps = PropsRuntime<'main'> & PropsLocale<'marketplace'> & InjectFace<ExtensionsPanelInjected>

type Translate = ExtensionsPanelProps['t']

/** The line under the name: what is happening, or where the program stands. */
function Status({ view, t }: { view: ExtensionView; t: Translate }): ReactNode {
  const { activity, installed, running } = view
  return (
    <p className={css.status} role="status">
      {activity !== null
        ? <><StateDot state="ongoing" />{t(`ext.phase.${activity.phase}`, { percent: activity.percent })}</>
        : installed || running
          ? <><StateDot state="done" />{t(installed ? 'ext.status.installed' : 'ext.status.open')}</>
          : t('ext.status.none')}
    </p>
  )
}

/** Why nothing can be installed here, or undefined when Install can be pressed. */
function obstacle({ installer: { state } }: ExtensionView): 'unpublished' | 'unsupported' | undefined {
  return state === 'unpublished' || state === 'unsupported' ? state : undefined
}

/** Why Install cannot be pressed, or why the last action did not finish. */
function Notice({ view, t }: { view: ExtensionView; t: Translate }): ReactNode {
  const { problem, installed, running, activity } = view
  if (activity !== null) return null
  const blocked = installed || running ? undefined : obstacle(view)
  // The reason that Install cannot be pressed already says what an attempt to install would.
  if (blocked !== undefined && (problem === null || problem.code === 'unpublished' || problem.code === 'unsupported')) {
    return <p className={css.notice}>{t(`ext.${blocked}`)}</p>
  }
  if (problem === null) return null
  return (
    <div className={css.notice} role="alert">
      <StateDot state={problem.code === 'cancelled' || problem.code === 'unsaved' ? 'warning' : 'error'} />
      <div>
        <p>{t(`ext.problem.${problem.code}`)}</p>
        {problem.detail !== '' && <p className={page.quiet}>{problem.detail}</p>}
      </div>
    </div>
  )
}

/**
 * The Extensions page: programs with their own screen that the agent works with.
 * @param props - composed slot props.
 * @returns the page.
 */
export function ExtensionsPanel({
  useExtensions, install, open, uninstall, disconnect, cancel, showWorkbench, t,
}: ExtensionsPanelProps): ReactNode {
  const view = useExtensions(state => state.agent3d)
  const failed = useExtensions(state => state.failed)
  const [info, setInfo] = useState(false)
  const [asking, setAsking] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [refusal, setRefusal] = useState('')
  /** Whether the user pressed Open and waits for the program's screen. */
  const [opening, setOpening] = useState(false)

  const act = async (action: () => Promise<void>): Promise<void> => {
    setAsking(true)
    setRefusal('')
    setConfirming(false)
    try {
      await action()
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : String(error))
    } finally {
      setAsking(false)
    }
  }
  useEffect(() => {
    if (!opening || view === undefined || view.activity !== null) return
    setOpening(false)
    if (view.running && view.problem === null) showWorkbench()
  }, [opening, view, showWorkbench])

  const here = view !== undefined && (view.installed || view.running)
  const busy = asking || view === undefined || view.activity !== null
  return (
    <div className={page.page}>
      <div className={page.column}>
        <header className={page.head}>
          <span className={page.headIcon} aria-hidden="true"><IconExtensionsOutline16 size={22} /></span>
          <div className={page.headText}>
            <h1>{t('extensions')}</h1>
            <p>{t('extensionsSubtitle')}</p>
          </div>
        </header>
        {failed && <p className={page.status} data-tone="error" role="alert"><StateDot state="error" />{t('ext.loadFailed')}</p>}
        <article className={css.card} data-extension="agent3d" aria-label={t('ext.name')}>
          <div className={css.text}>
            <div className={css.title}>
              <Agent3DLogo size={56} />
              <div>
                <h2>{t('ext.name')}</h2>
                {view !== undefined && <Status view={view} t={t} />}
              </div>
            </div>
            <p className={css.about}>{t('ext.about')}</p>
            <div className={css.try}>
              <h3>{t('try')}</h3>
              <blockquote className={page.example}>{t('ext.ask')}</blockquote>
            </div>
            <div className={css.foot}>
              {view !== undefined && <Notice view={view} t={t} />}
              {refusal !== '' && <p className={css.notice} role="alert"><StateDot state="error" />{refusal}</p>}
              {confirming && <p className={css.notice}>{t('ext.keeps')}</p>}
              <div className={css.actions}>
                {here
                  ? (
                    <Button variant="primary" disabled={busy} onClick={() => { void act(async () => { await open(); setOpening(true) }) }}>
                      {t('ext.open')}
                    </Button>
                  )
                  : (
                    <Button variant="primary" disabled={busy || obstacle(view) !== undefined} onClick={() => { void act(install) }}>
                      {t('ext.install')}
                    </Button>
                  )}
                <Button variant="outline" onClick={() => { setInfo(true) }}>{t('ext.more')}</Button>
                {view?.activity?.phase === 'downloading' && (
                  <Button variant="outline" disabled={asking} onClick={() => { void act(cancel) }}>{t('ext.cancel')}</Button>
                )}
                {view?.installed === true && (
                  <Button
                    variant="outline" disabled={busy} className={confirming ? page.danger : undefined}
                    onClick={() => { if (confirming) void act(uninstall); else setConfirming(true) }}
                  >
                    {t(confirming ? 'ext.uninstallConfirm' : 'ext.uninstall')}
                  </Button>
                )}
                {view?.installed === false && view.enabled && view.activity === null && (
                  <Button variant="outline" disabled={busy} onClick={() => { void act(disconnect) }}>{t('disconnect')}</Button>
                )}
              </div>
            </div>
          </div>
          <img className={css.picture} src={AGENT3D_PICTURE} width={1180} height={757} alt={t('ext.picture')} />
        </article>
      </div>
      {info && <ExtensionInfo view={view} onClose={() => { setInfo(false) }} t={t} />}
    </div>
  )
}
