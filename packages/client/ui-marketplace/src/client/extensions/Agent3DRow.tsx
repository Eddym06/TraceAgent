/** The row of one Agent3D call in the conversation: what it does in plain words, its pictures, and the way to the workbench. */

import { useEffect, useState, type ReactNode } from 'react'
import { StateDot } from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale } from '@eddym06/traceagent-client-ui-slots'
import type { ToolCallViewProps } from '@eddym06/traceagent-client-ui-tool/client'
import type { MarketplaceLocaleKey } from '../locales.ts'
import { Agent3DLogo } from './Agent3DLogo.tsx'
import css from './Agent3DRow.module.css'

/** Registration-side actions of the row. */
export interface Agent3DRowInjected {
  /** Show the workbench because a call started; acts once per session. */
  openOnce: (sessionId: string) => void
  /** Show the workbench because the user asked. */
  open: () => void
}

/** Full props of the row. */
export type Agent3DRowProps = ToolCallViewProps & PropsLocale<'marketplace'> & InjectFace<Agent3DRowInjected>

/** Kinds of work, each with the start of the tool names that do it. A new tool of the program falls in `project`. */
const WORK: readonly (readonly [MarketplaceLocaleKey, RegExp])[] = [
  ['ext.does.look', /^(agent_look|view|photos|video|phone|scenes|demo)/],
  ['ext.does.verify', /^(checks|verify|safety|measure|fea_|motion_|parts_check|parts_inspect|shape_info)/],
  ['ext.does.manufacture', /^(print_|cnc|making|export|shape_export)/],
  ['ext.does.electronics', /^(electronics|firmware|cables)/],
  ['ext.does.assemble', /^(joints|fits|steps|hands|gestures|guide|parts_place|groups)/],
  ['ext.does.shape', /^(shape_|forge|parts_|panels|import_file)/],
]

/**
 * Say what a call does.
 * @param toolName - wire name, `mcp__agent3d__<tool>`.
 * @returns the key of the sentence.
 */
export function describeWork(toolName: string): MarketplaceLocaleKey {
  const tool = toolName.split('__').slice(2).join('__')
  return WORK.find(([, names]) => names.test(tool))?.[0] ?? 'ext.does.project'
}

/** The pictures a settled call returned, through the session's authorized loader. */
function Pictures({ block, loadImage, label }: Pick<ToolCallViewProps, 'block' | 'loadImage'> & { label: string }): ReactNode {
  const images = 'kind' in block ? block.content.flatMap(part => part.type === 'image' ? [part.attachment] : []) : []
  const key = images.map(image => image.attachmentId).join(',')
  const [urls, setUrls] = useState<readonly string[]>([])
  useEffect(() => {
    let current = true
    Promise.all(images.map(image => loadImage(image))).then(
      (loaded) => { if (current) setUrls(loaded) },
      () => {
        // A picture that cannot be read leaves the row without it; the workbench still shows the project.
      },
    )
    return () => { current = false }
    // The ids identify the pictures; the list itself is rebuilt on every render.
  }, [key, loadImage])
  if (urls.length === 0) return null
  return <div className={css.pictures}>{urls.map(url => <img key={url} src={url} alt={label} />)}</div>
}

/**
 * One Agent3D call.
 * @param props - composed slot props.
 * @returns the row.
 */
export function Agent3DRow({ toolName, block, sessionId, inspect, loadImage, openOnce, open, t }: Agent3DRowProps): ReactNode {
  const state = !('kind' in block) ? 'running' : block.error?.code === 'interrupted' ? 'stopped' : block.isError ? 'error' : 'ok'
  useEffect(() => {
    if (state === 'running') openOnce(sessionId)
  }, [state, sessionId, openOnce])
  return (
    <div className={css.row} data-tool={toolName} data-state={state}>
      <div className={css.line}>
        {state === 'error' || state === 'stopped'
          ? <StateDot state={state === 'error' ? 'error' : 'warning'} />
          : <Agent3DLogo size={16} />}
        <span className={css.name}>{t('ext.name')}</span>
        <span className={css.work}>{t(describeWork(toolName))}</span>
        <button type="button" className={css.action} onClick={open}>{t('ext.see')}</button>
        {inspect !== undefined && <button type="button" className={css.action} onClick={inspect}>{t('ext.inspect')}</button>}
      </div>
      <Pictures block={block} loadImage={loadImage} label={t('ext.pictureOfCall')} />
    </div>
  )
}
