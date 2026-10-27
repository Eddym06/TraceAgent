/**
 * Stage one of this package's registration: what the `terminal` and `job-output` tab types ARE.
 *
 * Both are pages: they claim no address. The Overview menu opens the terminal; a row of the
 * Background Tasks block opens the task output with the job it names as navigation parameter.
 */
import type { SidebarRightTabDefinition } from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type { TranslateNS } from '@eddym06/traceagent-client-locale/client'
import { IconTerminalOutline16, type IconProps } from '@eddym06/traceagent-client-ui-primitives'
import type {} from './locales.ts'

/** The terminal tab kind. */
export const TERMINAL_KIND = 'terminal'

/** The task-output tab kind. */
export const JOB_OUTPUT_KIND = 'job-output'

/** Identity of the terminal implementation in the tab system, and the key its body registers under. */
export const TERMINAL_ID = '@eddym06/traceagent-client-ui-sidebar-terminal'

/** Identity of the task-output implementation. */
export const JOB_OUTPUT_ID = '@eddym06/traceagent-client-ui-sidebar-terminal#job-output'

declare module '@eddym06/traceagent-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    /** The background job whose output the task-output tab shows. */
    'job-output': { readonly jobId: string }
  }
}

/** The prompt glyph at the guide capsule's size, as the chip title draws it. */
function TerminalGlyph({ size, className }: IconProps) {
  return <IconTerminalOutline16 size={size} className={className} />
}

/**
 * The terminal type's registry definition.
 * @param t - namespace-bound translate, read fresh on every label call.
 * @returns the definition to register.
 */
export function terminalDefinition(t: TranslateNS<'sidebarTerminal'>): SidebarRightTabDefinition {
  return {
    id: TERMINAL_ID,
    kind: TERMINAL_KIND,
    priority: 'builtin',
    title: () => t('type.label'),
    guide: [{
      order: 30,
      title: () => t('guide.title'),
      description: () => t('guide.description'),
      icon: TerminalGlyph,
    }],
  }
}

/**
 * The task-output type's registry definition. It is not offered in the guide: a task is picked
 * from the Overview menu, so an empty tab would have nothing to show.
 * @param t - namespace-bound translate, read fresh on every label call.
 * @returns the definition to register.
 */
export function jobOutputDefinition(t: TranslateNS<'sidebarTerminal'>): SidebarRightTabDefinition {
  return {
    id: JOB_OUTPUT_ID,
    kind: JOB_OUTPUT_KIND,
    priority: 'builtin',
    title: () => t('job.type.label'),
  }
}
