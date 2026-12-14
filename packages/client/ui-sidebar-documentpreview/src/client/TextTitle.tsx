/**
 * The text type's chip title: the same file glyph the Files tree shows, before the name
 * the registry captured at open time. Registered under
 * `sidebar.right.pane.tab.title`; without it the chip would show the bare name.
 */
import type { ReactNode } from 'react'
import type { PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { MaterialFileIcon } from '@eddym06/traceagent-client-ui-primitives'
import css from './TextPreview.module.css'

/**
 * The title as the chip and a floating panel's header show it.
 * @param props - the tab information hook.
 * @returns the file's 16px glyph followed by the tab's title text.
 */
export function TextTitle({ useTabInfo }: PropsRuntime<'sidebar.right.pane.tab.title'>): ReactNode {
  const { tab } = useTabInfo()
  return (
    <>
      <MaterialFileIcon name={tab.title} size={16} className={css.titleIcon} />
      {tab.title}
    </>
  )
}
