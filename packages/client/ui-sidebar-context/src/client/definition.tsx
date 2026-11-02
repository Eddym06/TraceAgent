/**
 * Stage one of this package's registration: what the `context` tab type IS.
 *
 * The type is a page: it claims no address. The guide page offers it as an entry, and the Overview menu's
 * Context row opens it.
 */
import type { SidebarRightTabDefinition } from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type { TranslateNS } from '@eddym06/traceagent-client-locale/client'
import { IconGaugeOutline16, type IconProps } from '@eddym06/traceagent-client-ui-primitives'
import type {} from './locales.ts'

/** The tab kind this package owns. */
export const CONTEXT_KIND = 'context'

/** This implementation's identity in the tab system, and the key its body registers under. */
export const CONTEXT_ID = '@eddym06/traceagent-client-ui-sidebar-context'

/** The type's gauge at the guide capsule's glyph size, as the chip title draws it. */
function GaugeGlyph({ size, className }: IconProps) {
  return <IconGaugeOutline16 size={size} className={className} />
}

/**
 * The context type's registry definition.
 * @param t - namespace-bound translate, read fresh on every label call.
 * @returns the definition to register.
 */
export function contextDefinition(t: TranslateNS<'sidebarContext'>): SidebarRightTabDefinition {
  return {
    id: CONTEXT_ID,
    kind: CONTEXT_KIND,
    priority: 'builtin',
    title: () => t('type.label'),
    guide: [{
      order: 15,
      title: () => t('guide.title'),
      description: () => t('guide.description'),
      icon: GaugeGlyph,
    }],
  }
}
