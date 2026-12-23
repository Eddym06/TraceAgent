/**
 * Text filtering of event payloads before they enter the log. A vault of
 * secret values registers one so that text from outside the model (tool
 * output, notices, prompts) cannot carry a value into the log, and therefore
 * not into the model history derived from it.
 * @module @eddym06/traceagent-session/text-filter
 */

import type { JsonValue } from '@eddym06/traceagent-util-values'
import type { SessionEventType } from './types.ts'

/**
 * Rewrite one string of an event payload. It runs synchronously inside
 * {@link Session.append}, so it must be fast, must not throw, and must return
 * its input when there is nothing to change.
 * @param text - one string leaf of the payload.
 * @returns the string to record.
 */
export type SessionTextFilter = (text: string) => string

/**
 * Events recorded verbatim. The first three are the model's own output, which
 * the log keeps equal to the provider stream; the other two are assembled by
 * the harness and compared with the next request to detect a change.
 */
const VERBATIM_TYPES: ReadonlySet<SessionEventType> = new Set<SessionEventType>([
  'assistant/message', 'assistant/attempt', 'tool/call', 'system/message', 'request/header',
])

/** Fields that hold a discriminant or an identity: rewriting one would break the event, not hide a text. */
const STRUCTURAL_KEY = /^(?:type|kind|role|id|\w*Ids?)$/

function rewrite(value: JsonValue, filter: SessionTextFilter): JsonValue {
  if (typeof value === 'string') return filter(value)
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(item => rewrite(item, filter))
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, STRUCTURAL_KEY.test(key) ? item : rewrite(item, filter)]))
}

/**
 * Apply filters to one detached event payload.
 * @param type - event type, which decides whether the payload is recorded verbatim.
 * @param data - detached JSON payload.
 * @param filters - active filters, applied in registration order.
 * @returns the payload to record.
 */
export function filterEventText(
  type: SessionEventType,
  data: JsonValue,
  filters: Iterable<SessionTextFilter>,
): JsonValue {
  if (VERBATIM_TYPES.has(type)) return data
  let result = data
  for (const filter of filters) result = rewrite(result, filter)
  return result
}
