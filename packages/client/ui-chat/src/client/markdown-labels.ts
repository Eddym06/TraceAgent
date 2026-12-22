/** Localized copy adapters for Cordis-free Markdown primitives. */

import type { MarkdownLabels } from '@eddym06/traceagent-client-ui-primitives'
import type { ChatViewSlotProps } from './contract/slots.ts'

/**
 * Build the complete Markdown chrome copy for one locale revision.
 * @param t - Chat locale seat.
 * @returns Labels for code fences and footnotes.
 * @param onRunTerminalCommand - runs a command the user clicked in a code block.
 */
export function markdownLabels(
  t: ChatViewSlotProps['t'],
  onRunTerminalCommand?: (command: string) => void,
): MarkdownLabels {
  return {
    code: {
      copyLabel: t('copy'),
      copiedLabel: t('copied'),
      mermaidLabel: t('markdown.mermaid'),
      htmlPreview: {
        run: t('markdown.htmlPreview.run'),
        stop: t('markdown.htmlPreview.stop'),
        title: t('markdown.htmlPreview.title'),
        reload: t('markdown.htmlPreview.reload'),
        expand: t('markdown.htmlPreview.expand'),
        collapse: t('markdown.htmlPreview.collapse'),
      },
      ...(onRunTerminalCommand === undefined ? {} : {
        terminalRun: {
          runLabel: t('markdown.terminal.run'),
          badgeLabel: t('markdown.terminal.badge'),
          editorLabel: t('markdown.terminal.editor'),
          onRun: onRunTerminalCommand,
        },
      }),
    },
    footnotes: t('markdown.footnotes'),
  }
}
