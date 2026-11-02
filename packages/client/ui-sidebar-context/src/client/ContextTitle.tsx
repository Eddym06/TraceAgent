/**
 * The context type's chip title: the gauge before the type's label.
 * Registered under `sidebar.right.pane.tab.title`; without it the chip would show the bare label.
 */
import type { ReactNode } from 'react'
import { IconGaugeOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './ContextBody.module.css'

/**
 * The title as the chip and a floating panel's header show it.
 * @param props - the tab information hook.
 * @returns the gauge followed by the tab's title text.
 */
export function ContextTitle({ useTabInfo }: PropsRuntime<'sidebar.right.pane.tab.title'>): ReactNode {
  const { tab } = useTabInfo()
  return (
    <>
      <IconGaugeOutline16 size={16} className={css.titleIcon} />
      {tab.title}
    </>
  )
}
