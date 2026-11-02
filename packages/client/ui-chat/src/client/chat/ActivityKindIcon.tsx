import type { ReactElement } from 'react'
import {
  IconAlarmClockOutline16, IconBrowseOutline16, IconChecklistOutline14, IconContextInjectionOutline16,
  IconDatabaseOutline16, IconGlobeOutline14, IconInterAgentOutline16, IconPanelLeftOutline16, IconPlanOutline14,
  IconPlugOutline16, IconQuestionOutline14, IconRefreshOutline14, IconSearchOutline16, IconSparkle16,
  IconTerminalOutline16, IconThinkOutline14,
} from '@eddym06/traceagent-client-ui-primitives'
import type { LiveKind } from './activity-labels.ts'

const ICONS = {
  read: IconBrowseOutline16,
  search: IconSearchOutline16,
  web: IconGlobeOutline14,
  edit: IconPanelLeftOutline16,
  create: IconPanelLeftOutline16,
  command: IconTerminalOutline16,
  test: IconChecklistOutline14,
  subagent: IconInterAgentOutline16,
  browser: IconGlobeOutline14,
  memory: IconDatabaseOutline16,
  plan: IconPlanOutline14,
  ask: IconQuestionOutline14,
  schedule: IconAlarmClockOutline16,
  context: IconContextInjectionOutline16,
  retry: IconRefreshOutline14,
  tool: IconPlugOutline16,
  reasoning: IconThinkOutline14,
  other: IconSparkle16,
} as const satisfies Record<LiveKind, unknown>

/**
 * Small symbol that names the action shown on the live pill.
 * @param props - the action kind and an optional class name.
 * @returns the icon for that kind.
 */
export function ActivityKindIcon({ kind, className }: { kind: LiveKind; className?: string | undefined }): ReactElement {
  const Icon = ICONS[kind]
  return <Icon {...(className === undefined ? {} : { className })} />
}
