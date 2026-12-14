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

const description = 'Show an interactive drawing inside the chat, written as an HTML fragment or an <svg>. '
  + 'Use it for a UI mockup, a comparison of design options, a diagram, a chart, or a small calculator the user can play with. '
  + 'Do not use it for plain text, code, or a table that markdown shows well, and never to ask a question that blocks your work: use ask_user_question for that. '
  + 'The drawing runs in an isolated frame with no network and no file access: inline all CSS and JavaScript, use no external URLs, images or fonts. '
  + 'Layout: the frame has a transparent background, is as wide as the chat (about 600 pixels, narrower on a phone) and grows with its content up to 1200 pixels. '
  + 'Let the content set the height: no vh units, no height:100%, no position:fixed, no inner scrolling. '
  + 'Style: flat and compact, using the CSS variables --widget-text, --widget-muted, --widget-border, --widget-surface and --widget-accent so it follows the app theme; no hard-coded page colours. '
  + 'Buttons: sendPrompt(text), called from a click handler, puts that text in the user\'s message box; the user decides whether to send it. '
  + 'When comparing options, show them side by side with one button each, such as sendPrompt("Implement option A"). '
  + 'Write labels in the user\'s language. Put explanations in your reply, not in the drawing, and call this once per comparison.'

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
