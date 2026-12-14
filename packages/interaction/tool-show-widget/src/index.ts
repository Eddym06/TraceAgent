/**
 * Model-facing `show_widget` tool.
 *
 * The tool records one drawing, written as an HTML fragment or an SVG, and returns
 * at once. A client presents the recorded call in an isolated frame; the Host runs
 * none of the code.
 *
 * @module @eddym06/traceagent-tool-show-widget
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { defineTool } from '@eddym06/traceagent-tools'

export const name = 'tool-show-widget'
export const inject = ['tools']

/** Longest accepted title, in characters. */
const MAX_TITLE = 80

/** Deployment limits of the tool. */
export interface Config {
  /** Largest accepted drawing, in UTF-8 bytes. Defaults to 200 000. */
  maxCodeBytes?: number
}

/** Validated configuration. */
export const Config: z<Config> = z.object({
  maxCodeBytes: z.number().step(1).min(1_000).max(2_000_000).default(200_000),
})

const description = 'Show an interactive drawing inside the chat: a mockup, diagram, chart or small calculator, '
  + 'written as an HTML fragment or an <svg>. Use it when a picture explains better than text, or to let the user '
  + 'compare design options. It runs in an isolated frame with no network and no file access: inline all CSS and '
  + 'JavaScript and use no external URLs. The frame has a transparent background and sizes itself to the content. '
  + 'Style with the CSS variables --widget-text, --widget-muted, --widget-border, --widget-surface and '
  + '--widget-accent so it follows the app theme. Call sendPrompt(text) from a click handler to put text in the '
  + 'user\'s message box; the user decides whether to send it. Put explanations in your reply, not in the drawing.'

/**
 * Register the tool on the session's tool registry.
 * @param ctx - session context carrying `ctx.tools`.
 * @param config - validated limits.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const maxCodeBytes = Config(config).maxCodeBytes as number
  ctx.tools.register(defineTool({
    name: 'show_widget',
    description,
    parameters: {
      title: { type: 'string', required: true, description: 'Short name of the drawing, shown above it.' },
      code: { type: 'string', required: true, description: 'The HTML fragment or <svg> element to draw.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { shown: { type: 'boolean', required: true } } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    execute(args) {
      const title = args.title.trim()
      if (title === '') throw new Error('show_widget: title must not be empty')
      if (title.length > MAX_TITLE) {
        throw new Error(`show_widget: title is ${String(title.length)} characters; the limit is ${String(MAX_TITLE)}`)
      }
      if (args.code.trim() === '') throw new Error('show_widget: code must not be empty')
      const bytes = Buffer.byteLength(args.code, 'utf8')
      if (bytes > maxCodeBytes) {
        throw new Error(`show_widget: code is ${String(bytes)} bytes; the limit is ${String(maxCodeBytes)}`)
      }
      return Promise.resolve({ shown: true })
    },
  }))
}
