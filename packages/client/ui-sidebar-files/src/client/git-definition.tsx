/**
 * Stage one of the Git Tree registration: what the `git-tree` tab type IS.
 *
 * Like the file tree, it is a page, not a viewer: it claims no address. The guide
 * offers it after the file tree (a higher order), so a freshly opened right
 * Sidebar shows Files first, while the pane still remembers Git Tree when that
 * was the last tab in use.
 */
import type { SidebarRightTabDefinition } from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type { TranslateNS } from '@eddym06/traceagent-client-locale/client'
import { IconBranchOutline16, type IconProps } from '@eddym06/traceagent-client-ui-primitives'
import type {} from './locales.ts'

/** The tab kind this view owns. */
export const GIT_KIND = 'git-tree'

/** This implementation's identity in the tab system, and the key its body registers under. */
export const GIT_ID = '@eddym06/traceagent-client-ui-sidebar-files#git-tree'

/** The branch glyph at the guide capsule's size, as the chip title draws it. */
function BranchGlyph({ size, className }: IconProps) {
  return <IconBranchOutline16 size={size} className={className} />
}

/**
 * The Git Tree type's registry definition.
 * @param t - namespace-bound translate, read fresh on every label call.
 * @returns the definition to register.
 */
export function gitDefinition(t: TranslateNS<'sidebarFiles'>): SidebarRightTabDefinition {
  return {
    id: GIT_ID,
    kind: GIT_KIND,
    priority: 'builtin',
    title: () => t('git.title'),
    guide: [{
      order: 20,
      title: () => t('git.guide.title'),
      description: () => t('git.guide.description'),
      icon: BranchGlyph,
    }],
  }
}
