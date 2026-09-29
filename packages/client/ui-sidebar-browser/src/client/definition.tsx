/**
 * Stage one of this package's registration: what the `browser` tab type IS.
 *
 * The type is a page: it claims no address. The guide page offers it as an entry box, and
 * the first `browser_*` tool call of a session opens it.
 */
import type { SidebarRightTabDefinition } from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type { TranslateNS } from '@eddym06/traceagent-client-locale/client'
import { IconGlobeOutline14, type IconProps } from '@eddym06/traceagent-client-ui-primitives'
import type {} from './locales.ts'

/** The tab kind this package owns. */
export const BROWSER_KIND = 'browser'

/** This implementation's identity in the tab system, and the key its body registers under. */
export const BROWSER_ID = '@eddym06/traceagent-client-ui-sidebar-browser'

/** The type's globe at the guide capsule's glyph size, as the chip title draws it. */
function GlobeGlyph({ size, className }: IconProps) {
  return <IconGlobeOutline14 size={size} className={className} />
}

/**
 * The browser type's registry definition.
 * @param t - namespace-bound translate, read fresh on every label call.
 * @returns the definition to register.
 */
export function browserDefinition(t: TranslateNS<'sidebarBrowser'>): SidebarRightTabDefinition {
  return {
    id: BROWSER_ID,
    kind: BROWSER_KIND,
    priority: 'builtin',
    title: () => t('type.label'),
    guide: [{
      order: 20,
      title: () => t('guide.title'),
      description: () => t('guide.description'),
      icon: GlobeGlyph,
    }],
  }
}
