/**
 * Masking of stored values in text. A value is recognized as written and in
 * the encodings a command or an API commonly echoes it in: JSON string
 * escapes, percent-encoding, hexadecimal, and Base64 at any byte offset (so a
 * `user:password` pair in a Basic header is recognized by its password alone).
 * A transformation outside this list is not recognized; the package README
 * states that limit.
 * @module @eddym06/traceagent-envyclock/redact
 */

import type { JsonValue } from '@eddym06/traceagent-util-values'

/**
 * Shortest value the vault stores. Below this, masking every occurrence would
 * garble ordinary output, and not masking would break the vault's promise.
 */
export const MIN_VALUE_LENGTH = 6

/** Shortest cut-off piece of a value masked at the start or end of a text. */
const MIN_FRAGMENT_LENGTH = 6

/** Shortest Base64 run that identifies a value rather than ordinary text. */
const MIN_BASE64_LENGTH = 8

/** Shortest line of a multi-line value recognized by itself, for output that re-wraps or prefixes lines. */
const MIN_LINE_LENGTH = 12

/** One value to hide and the name shown in its place. */
export interface RedactedValue {
  /** Name shown in the mask. */
  readonly name: string
  /** The plain value. */
  readonly value: string
}

/**
 * The text shown in place of a value.
 * @param name - the value's name in the vault.
 * @returns the mask.
 */
export function maskFor(name: string): string {
  return `[EnvyClock:${name}]`
}

/** Base64 of the value at each of the three byte offsets, cut to the characters that depend on the value alone. */
function base64Runs(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8')
  return [0, 1, 2].flatMap((offset) => {
    const encoded = Buffer.concat([Buffer.alloc(offset), bytes]).toString('base64')
    const run = encoded.slice(Math.ceil(offset * 8 / 6), Math.floor((offset + bytes.length) * 8 / 6))
    return run.length < MIN_BASE64_LENGTH ? [] : [run, run.replaceAll('+', '-').replaceAll('/', '_')]
  })
}

/** Every spelling of one value that masking recognizes. */
function spellings(value: string): string[] {
  const hex = Buffer.from(value, 'utf8').toString('hex')
  const percent = encodeURIComponent(value.toWellFormed())
  const lines = value.split(/\r?\n/)
  return [
    value,
    JSON.stringify(value).slice(1, -1),
    percent,
    percent.replaceAll('%20', '+'),
    hex,
    hex.toUpperCase(),
    ...base64Runs(value),
    // A PEM armor line is the same in every key, so it identifies nothing.
    ...lines.length === 1 ? [] : lines.filter(line => line.length >= MIN_LINE_LENGTH && !line.startsWith('-----')),
  ]
}

/** Hides a fixed set of values in text and JSON. An instance without values returns its input unchanged. */
export class Redactor {
  private readonly names = new Map<string, string>()
  private readonly pattern: RegExp | undefined
  private readonly values: readonly RedactedValue[]

  /**
   * @param values - the values to hide; on a shared spelling the first one names the mask.
   */
  constructor(values: readonly RedactedValue[]) {
    this.values = values
    for (const { name, value } of values) {
      for (const spelling of spellings(value)) {
        if (!this.names.has(spelling)) this.names.set(spelling, name)
      }
    }
    // Longest first, so a value that contains another one is masked whole.
    const ordered = [...this.names.keys()].sort((left, right) => right.length - left.length)
    this.pattern = ordered.length === 0
      ? undefined
      : new RegExp(ordered.map(spelling => spelling.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
  }

  /**
   * Hide every recognized spelling, and a value cut off at either end of the
   * text, as when a running command's output is read between two chunks.
   * @param text - text that may contain values.
   * @returns the masked text; the same string when nothing matched.
   */
  text(text: string): string {
    if (this.pattern === undefined || text.length < MIN_FRAGMENT_LENGTH) return text
    const masked = text.replace(this.pattern, match => maskFor(this.names.get(match) as string))
    return this.values.reduce((current, value) => this.edges(current, value), masked)
  }

  /**
   * Hide values in every string of a JSON value. Object keys are left alone.
   * @param value - JSON that may contain values.
   * @returns the masked JSON; the same reference when nothing matched.
   */
  json<T extends JsonValue>(value: T): T {
    if (this.pattern === undefined) return value
    return this.walk(value) as T
  }

  private walk(value: JsonValue): JsonValue {
    if (typeof value === 'string') return this.text(value)
    if (value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) {
      const next = value.map(item => this.walk(item))
      return next.every((item, index) => item === value[index]) ? value : next
    }
    const entries = Object.entries(value).map(([key, item]) => [key, this.walk(item)] as const)
    return entries.every(([key, item]) => item === value[key]) ? value : Object.fromEntries(entries)
  }

  /** Mask the longest cut-off head of a value at the end of the text, and tail at its start. */
  private edges(text: string, { name, value }: RedactedValue): string {
    let result = text
    for (let length = Math.min(value.length - 1, result.length); length >= MIN_FRAGMENT_LENGTH; length -= 1) {
      if (!result.endsWith(value.slice(0, length))) continue
      result = result.slice(0, -length) + maskFor(name)
      break
    }
    for (let length = Math.min(value.length - 1, result.length); length >= MIN_FRAGMENT_LENGTH; length -= 1) {
      if (!result.startsWith(value.slice(-length))) continue
      result = maskFor(name) + result.slice(length)
      break
    }
    return result
  }
}
