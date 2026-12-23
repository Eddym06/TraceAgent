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

/** Shortest cut-off piece of a value masked at a line end or a line start. */
const MIN_FRAGMENT_LENGTH = 6

/** Shortest Base64 run that identifies a value rather than ordinary text. */
const MIN_BASE64_LENGTH = 8

/** Shortest line of a multi-line value recognized by itself, for output that re-wraps or prefixes lines. */
const MIN_LINE_LENGTH = 12

/** Shortest piece masked by itself inside a text, when it lacks fewer than {@link MIN_FRAGMENT_LENGTH} characters of the value. */
const MIN_NEARLY_WHOLE_LENGTH = 12

/** One value to hide and the name shown in its place. */
export interface RedactedValue {
  /** Name shown in the mask. */
  readonly name: string
  /** The plain value. */
  readonly value: string
}

/** One value hidden only where it follows its variable's name, because it is too short or too ordinary to hide everywhere. */
export interface NamedValue extends RedactedValue {
  /** The variable the value follows. */
  readonly variable: string
}

/**
 * The text shown in place of a value.
 * @param name - the value's name in the vault.
 * @returns the mask.
 */
export function maskFor(name: string): string {
  return `[EnvyClock:${name}]`
}

function literal(text: string): string {
  return text.replaceAll(/[$()*+.?[\\\]^{|}]/g, '\\$&')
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

/** One way to write a value, and the shortest cut-off piece of it that is masked. */
interface Spelling {
  readonly name: string
  readonly text: string
  readonly least: number
}

/** Group spellings by the few characters every piece from one side holds, so that a scan finds candidates at once. */
function bySide(spellings: readonly Spelling[], keyOf: (text: string) => string): ReadonlyMap<string, readonly Spelling[]> {
  const groups = new Map<string, Spelling[]>()
  for (const spelling of spellings) {
    const key = keyOf(spelling.text)
    groups.set(key, [...groups.get(key) ?? [], spelling])
  }
  return groups
}

/** Pieces many texts share, so they identify no value: a PEM armor line, and the scheme of an address. */
const COMMON_PIECE = /^(?:-----[^\n]*|[a-z][a-z\d+.-]*:\/{0,2})$/

/** The name of an address scheme, which is also an ordinary word such as `postgres`. */
const SCHEME_NAME = /^[a-z][a-z\d+.-]*$/

/**
 * Change every string of a JSON value. Object keys are left alone.
 * @param value - the JSON.
 * @param change - what to do with one string.
 * @returns the changed JSON; the same reference when nothing changed.
 */
export function mapStrings<T extends JsonValue>(value: T, change: (text: string) => string): T {
  const walk = (item: JsonValue): JsonValue => {
    if (typeof item === 'string') return change(item)
    if (item === null || typeof item !== 'object') return item
    if (Array.isArray(item)) {
      const next = item.map(walk)
      return next.every((entry, index) => entry === item[index]) ? item : next
    }
    const entries = Object.entries(item).map(([key, entry]) => [key, walk(entry)] as const)
    return entries.every(([key, entry]) => entry === item[key]) ? item : Object.fromEntries(entries)
  }
  return walk(value) as T
}

/** Hides a fixed set of values in text and JSON. An instance without values returns its input unchanged. */
export class Redactor {
  /** The spellings by their first and by their last characters, the longest one first. */
  private readonly starts: ReadonlyMap<string, readonly Spelling[]>
  private readonly ends: ReadonlyMap<string, readonly Spelling[]>
  /** An assignment of each variable whose value is hidden beside its name, and what to show for each value. */
  private readonly assignments: RegExp | undefined
  private readonly besideName = new Map<string, string>()

  /**
   * @param values - the values to hide; on a shared spelling the first one names the mask.
   * @param named - the values to hide only beside their variable.
   */
  constructor(values: readonly RedactedValue[], named: readonly NamedValue[] = []) {
    for (const { variable, value, name } of named) this.besideName.set(`${variable}=${value}`, name)
    const alternatives = named.map(({ variable, value }) => `${literal(variable)}(?:["']?\\s*[=:]\\s*["'\`]?)${literal(value)}`)
    if (alternatives.length > 0) this.assignments = new RegExp(`(?<![\\w])(?:${alternatives.join('|')})(?![\\w])`, 'g')
    const known = new Map<string, Spelling>()
    for (const { name, value } of values) {
      for (const text of spellings(value)) {
        if (known.has(text)) continue
        known.set(text, { text, name, least: text === value ? MIN_FRAGMENT_LENGTH : MIN_BASE64_LENGTH })
      }
    }
    // Longest first, so a value that contains another one is masked whole.
    const ordered = [...known.values()].sort((left, right) => right.text.length - left.text.length)
    this.starts = bySide(ordered, text => text.slice(0, MIN_FRAGMENT_LENGTH))
    this.ends = bySide(ordered, text => text.slice(-MIN_FRAGMENT_LENGTH))
  }

  /**
   * Hide every recognized spelling, and a value that arrived in two pieces.
   * One piece at either end of the text is masked by itself, because the other
   * one is in another read. Two pieces inside the text are masked when
   * together they are the value: a program's output can be read between two
   * chunks, and a stderr heading or a notice is then put between them.
   * @param text - text that may contain values.
   * @returns the masked text; the same string when nothing matched.
   */
  text(text: string): string {
    const rest = this.assignments === undefined ? text : text.replaceAll(this.assignments, match => this.assignment(match))
    if (this.starts.size === 0 || rest.length < MIN_FRAGMENT_LENGTH) return rest
    return this.cutOff(this.whole(rest))
  }

  /** Mask the value of one assignment that {@link assignments} matched. */
  private assignment(text: string): string {
    const [, lead, value] = /^([^=:]+[=:]\s*["'`]?)([^]*)$/.exec(text) as unknown as [string, string, string]
    const variable = /^[\w.-]+/.exec(lead) as RegExpExecArray
    return lead + maskFor(this.besideName.get(`${variable[0]}=${value}`) as string)
  }

  /**
   * Hide values in every string of a JSON value. Object keys are left alone.
   * @param value - JSON that may contain values.
   * @returns the masked JSON; the same reference when nothing matched.
   */
  json<T extends JsonValue>(value: T): T {
    if (this.starts.size === 0 && this.assignments === undefined) return value
    return mapStrings(value, text => this.text(text))
  }

  /** Mask every spelling that is there in full. */
  private whole(text: string): string {
    let shown = ''
    let kept = 0
    for (let at = 0; at + MIN_FRAGMENT_LENGTH <= text.length; at += 1) {
      const found = this.starts.get(text.slice(at, at + MIN_FRAGMENT_LENGTH))?.find(spelling => text.startsWith(spelling.text, at))
      if (found === undefined) continue
      shown += text.slice(kept, at) + maskFor(found.name)
      kept = at + found.text.length
      at = kept - 1
    }
    return kept === 0 ? text : shown + text.slice(kept)
  }

  /** Mask the two pieces of a cut value, or the one piece an end of the text holds. */
  private cutOff(text: string): string {
    const found: { start: number; end: number; name: string }[] = []
    const seen = new Map<string, number>()
    // The scan moves forward, so one search per piece is enough however often its beginning occurs.
    const later = (piece: string, from: number): number => {
      const known = seen.get(piece)
      if (known !== undefined && (known < 0 || known >= from)) return known
      const next = text.indexOf(piece, from)
      seen.set(piece, next)
      return next
    }
    const alone = (start: number, end: number, { name, text: whole, least }: Spelling): void => {
      const piece = text.slice(start, end)
      const scheme = SCHEME_NAME.test(piece) && /^(?::|%3A)/.test(whole.slice(piece.length))
      if (piece.length >= least && !scheme && !COMMON_PIECE.test(piece)) found.push({ start, end, name })
    }
    for (let at = 0; at + MIN_FRAGMENT_LENGTH <= text.length; at += 1) {
      const seed = text.slice(at, at + MIN_FRAGMENT_LENGTH)
      for (const spelling of this.starts.get(seed) ?? []) {
        let end = at + seed.length
        while (end < text.length && text[end] === spelling.text[end - at]) end += 1
        if (end === text.length) {
          alone(at, end, spelling)
          continue
        }
        const rest = spelling.text.slice(end - at)
        const long = rest.length >= MIN_FRAGMENT_LENGTH
        // A short rest is no evidence by itself, so the piece must also end where text was put in.
        if (!long && text[end] !== '\n' && text[end] !== '[') continue
        const other = later(long ? rest : `\n${rest}`, end)
        if (other >= 0) found.push({ start: other + (long ? 0 : 1), end: other + (long ? 0 : 1) + rest.length, name: spelling.name })
        if (other >= 0 || (!long && end - at >= MIN_NEARLY_WHOLE_LENGTH)) found.push({ start: at, end, name: spelling.name })
      }
      for (const spelling of this.ends.get(seed) ?? []) {
        const end = at + seed.length
        const whole = spelling.text
        let start = at
        while (start > 0 && text[start - 1] === whole[whole.length - (end - start) - 1]) start -= 1
        const first = whole.slice(0, whole.length - (end - start))
        if (start === 0) alone(start, end, spelling)
        // A longer first piece was found from its own side.
        if (first.length >= MIN_FRAGMENT_LENGTH) continue
        const other = Math.max(text.lastIndexOf(`${first}\n`, start), text.lastIndexOf(`${first}[`, start))
        if (other >= 0) found.push({ start: other, end: other + first.length, name: spelling.name })
        if (other >= 0 || end - start >= MIN_NEARLY_WHOLE_LENGTH) found.push({ start, end, name: spelling.name })
      }
    }
    if (found.length === 0) return text
    let shown = ''
    let at = 0
    for (const { start, end, name } of found.sort((left, right) => left.start - right.start || right.end - left.end)) {
      if (end <= Math.max(at, start)) continue
      // Two pieces that overlap are one run of hidden text.
      if (start >= at) shown += text.slice(at, start) + maskFor(name)
      at = end
    }
    return shown + text.slice(at)
  }
}
