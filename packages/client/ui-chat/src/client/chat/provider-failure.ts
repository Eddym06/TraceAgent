/** Reading of the raw error text some providers return as a turn failure. */

/** What a provider error body states. */
export interface ProviderFailure {
  /** HTTP status, when the text names one. */
  status?: number
  /** The provider's own sentence, when the body carries one. */
  detail?: string
}

/**
 * Read a failure message made of a JSON error body, optionally after a status prefix.
 * @param message - the recorded failure message.
 * @returns the stated status and sentence, or undefined when the message is ordinary text.
 */
export function readProviderFailure(message: string): ProviderFailure | undefined {
  const match = /^\s*(?:(\d{3})\s*:?\s*)?(\{[\s\S]*\})\s*$/.exec(message)
  if (match === null) return undefined
  let body: unknown
  try {
    body = JSON.parse(match[2] as string)
  } catch {
    // Braces around text that is not JSON: an ordinary message.
    return undefined
  }
  const outer = body as { error?: unknown }
  const inner = (typeof outer.error === 'object' && outer.error !== null ? outer.error : outer) as
    { code?: unknown; message?: unknown }
  const code = Number(match[1] ?? inner.code)
  const status = Number.isInteger(code) && code >= 400 && code < 600 ? code : undefined
  const detail = typeof inner.message === 'string' && inner.message.trim() !== '' ? inner.message.trim() : undefined
  if (status === undefined && detail === undefined) return undefined
  return { ...status === undefined ? {} : { status }, ...detail === undefined ? {} : { detail } }
}
