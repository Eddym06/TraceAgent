/** Localized copy adapters for Cordis-free Markdown primitives. */

import type { MarkdownLabels } from '@eddym06/traceagent-client-ui-primitives'
import type { ChatViewSlotProps } from './contract/slots.ts'

/**
 * Build the complete Markdown chrome copy for one locale revision.
 * @param t - Chat locale seat.
 * @returns Labels for code fences and footnotes.
 */
export function markdownLabels(t: ChatViewSlotProps['t']): MarkdownLabels {
  return {
    code: {
      copyLabel: t('copy'),
      copiedLabel: t('copied'),
      mermaidLabel: t('markdown.mermaid'),
      htmlPreview: {
        run: t('markdown.htmlPreview.run'),
        title: t('markdown.htmlPreview.title'),
        reload: t('markdown.htmlPreview.reload'),
        expand: t('markdown.htmlPreview.expand'),
        collapse: t('markdown.htmlPreview.collapse'),
        close: t('markdown.htmlPreview.close'),
      },
    },
    footnotes: t('markdown.footnotes'),
  }
}
