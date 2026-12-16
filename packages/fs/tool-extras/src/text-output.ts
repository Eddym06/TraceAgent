/** The plain-text output shape the extras tools share. */

/** A tool output that is one block of text, rendered as is. */
export const TEXT_OUTPUT = {
  schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
  render: (_args: unknown, value: { text: string }) => [{ type: 'text' as const, text: value.text }],
} as const
