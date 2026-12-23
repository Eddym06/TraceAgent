/**
 * Reading, classifying, and rewriting `.env` files without losing a character.
 * A parsed file keeps every line as written, so an edit changes only what it
 * names: comments, quotes, `export`, duplicate names, and line ends survive.
 * @module @eddym06/traceagent-envyclock/dotenv
 */

import { maskFor } from './redact.ts'

/** How a value is quoted in its file. */
export type EnvQuote = '' | '"' | '\'' | '`'

/** One `NAME=value` in a file, also one that is commented out. */
export interface EnvPair {
  readonly name: string
  /** The value a program gets: without quotes, with `\n` expanded inside double quotes. */
  readonly value: string
  /** Offset of the first character after the quote, or of the bare value. */
  readonly start: number
  /** Offset after the last character of the value, before a closing quote. */
  readonly end: number
  readonly quote: EnvQuote
  /** One-based line the name is on. */
  readonly line: number
  /** Whether the line is commented out; its value is as secret as a live one. */
  readonly commented: boolean
  /** Whether a quote was opened and never closed. */
  readonly unclosed: boolean
}

/** Start of an assignment: an optional comment mark, an optional `export`, the name, and the sign. */
const ASSIGNMENT = /^([ \t]*)(#[ \t#]*)?(?:export[ \t]+)?([A-Za-z_][\w.-]*)[ \t]*=[ \t]*/

/** Undo the escapes a double-quoted value may hold. */
function unescaped(text: string): string {
  return text.replaceAll(/\\([\\"nrt$])/g, (_match, mark: string) => ({ n: '\n', r: '\r', t: '\t' })[mark] ?? mark)
}

/**
 * Find every assignment of a file.
 * @param text - the whole file.
 * @returns its assignments, in file order.
 */
export function parseEnv(text: string): EnvPair[] {
  const pairs: EnvPair[] = []
  let line = 1
  for (let at = 0; at < text.length; line += 1) {
    const stop = text.indexOf('\n', at)
    const lineEnd = stop < 0 ? text.length : stop
    const content = text.slice(at, lineEnd).replace(/\r$/, '')
    // A byte order mark belongs to the file, not to the first name.
    const mark = at === 0 && content.startsWith('\uFEFF') ? 1 : 0
    const match = ASSIGNMENT.exec(content.slice(mark))
    let next = lineEnd + 1
    if (match !== null) {
      const commented = match[2] !== undefined
      const from = at + mark + match[0].length
      const opening = text[from]
      const quote = opening === '"' || opening === '\'' || opening === '`' ? opening : ''
      const common = { name: match[3] as string, line, commented }
      const close = quote === '' ? -1 : closing(text, from + 1, quote, commented ? at + content.length : text.length)
      if (close >= 0) {
        const raw = text.slice(from + 1, close)
        pairs.push({ ...common, quote, start: from + 1, end: close, value: quote === '"' ? unescaped(raw) : raw, unclosed: false })
        const after = text.indexOf('\n', close)
        line += raw.split('\n').length - 1
        next = after < 0 ? text.length : after + 1
      } else {
        const rest = content.slice(from - at)
        // A space and a number sign start a comment behind a bare value.
        const raw = rest.replace(/(?:^|[ \t]+)#.*$/, '').trimEnd()
        pairs.push({ ...common, quote: '', start: from, end: from + raw.length, value: raw, unclosed: quote !== '' })
      }
    }
    at = next
  }
  return pairs
}

/** The end of a value whose closing quote is missing: the quote found belongs to the next assignment. */
const NEXT_ASSIGNMENT = /\n(?:export[ \t]+)?[A-Z_][A-Z\d_]*[ \t]*=[ \t]*$/

/** Offset of the closing quote, or -1. */
function closing(text: string, from: number, quote: string, limit: number): number {
  for (let at = from; at < limit; at += 1) {
    if (text[at] === '\\' && quote === '"') at += 1
    else if (text[at] === quote) return NEXT_ASSIGNMENT.test(text.slice(from, at)) ? -1 : at
  }
  return -1
}

/** What may be shown of one value. */
export type EnvVisibility =
  /** Hidden wherever it appears. */
  | 'secret'
  /** Hidden only next to its name: it is too short, or too ordinary a word, to hide everywhere. */
  | 'beside-name'
  /** Shown: a port, a switch, an address without a password. */
  | 'plain'

/** The part of a value to hide. */
export interface EnvSecret {
  /** Name shown in the label: the variable, with `.password` or `.token` for a part of an address. */
  readonly label: string
  readonly value: string
  /** Offset of the hidden part inside the value. */
  readonly offset: number
  readonly visibility: Exclude<EnvVisibility, 'plain'>
}

/** Words of a name that announce a secret, in English and Spanish. */
const SECRET_NAME = new RegExp([
  'key', 'token', 'secret', 'pass(?:word|wd|phrase|code)?', 'pwd', 'pw', 'cred(?:ential)?s?', 'auth', 'bearer', 'jwt', 'pat', 'pin',
  'salt', 'pepper', 'seed', 'mnemonic', 'cookie', 'session', 'private', 'cert(?:ificate)?', 'signature', 'signing', 'webhook', 'dsn',
  'license', 'clave', 'contrase(?:n|ni)a', 'llave', 'secreto', 'credencial(?:es)?', 'firma', 'licencia',
].map(word => `(?:^|_)${word}s?(?:_|$)`).join('|'), 'i')

/** Words that make a name harmless although another word of it announces a secret, such as `TOKEN_LIMIT` or `KEY_FILE`. */
const HARMLESS_NAME = new RegExp(`(?:^|_)(?:${[
  'limit', 'count', 'ttl', 'expir\\w*', 'timeout', 'size', 'length', 'max', 'min', 'enabled', 'disabled', 'file', 'path',
  'dir', 'url', 'uri', 'name', 'id', 'header', 'type', 'algorithm', 'issuer', 'audience', 'region', 'version', 'public',
  'publishable',
].join('|')})(?:_|$)`, 'i')

/** Formats of keys that services issue; such a value is secret under any name. */
const KNOWN_KEY = new RegExp(`^(?:${[
  'sk', 'rk', 'whsec', 'pk_live', 'ghp', 'gho', 'ghu', 'ghs', 'ghr', 'github_pat', 'glpat', 'xox[abeoprs]', 'xapp', 'AKIA',
  'ASIA', 'AIza', 'ya29', 'npm', 'pypi', 'dop_v1', 're', 'SG', 'hf', 'gsk', 'key', 'shpat', 'shpss', 'lin_api', 'ntn',
  'secret', 'pplx', 'r8', 'tvly', 'eyJ',
].join('|')})[_.-]?[\\w.+/=-]{12,}$`)

/** Values that describe a setting. */
const SETTING = /^(?:|true|false|yes|no|on|off|null|none|undefined|-?\d{1,9}(?:\.\d+)?(?:ms|s|m|h|d|kb|mb|gb|px|%)?)$/i

const ADDRESS = /^((?:[a-z][a-z\d+.-]*:\/\/)?)([^\r\n]*)$/i

/** A login and a host, as an address without its scheme. */
const LOGIN = /^[^\s:@/]+:[^\s@]+@[\w.-]+(?::\d+)?(?:\/\S*)?$/

/** Hosts whose path is the secret. */
const WEBHOOK_HOST = new RegExp(`(?:^|[.@])(?:${[
  'hooks\\.slack\\.com', 'discord(?:app)?\\.com', 'webhook\\.office\\.com', 'chat\\.googleapis\\.com', 'api\\.telegram\\.org',
  'hooks\\.zapier\\.com', 'hook\\.[\\w.]*make\\.com', 'webhook\\.site',
].join('|')})(?::\\d+)?$`, 'i')

/** Query parameters that carry a secret. */
const SECRET_PARAMETER = /[?&;]([^=&;#]*(?:key|token|secret|pass|pwd|sig|auth|AccountKey|SharedAccessKey)[^=&;#]*)=([^&;#]+)/gi

/** An ordinary word or phrase, which would be hidden all over a conversation. */
const ORDINARY = /^(?:[a-z]+|[A-Z][a-z]*|[A-Z]+)(?:[ _.-](?:[a-z]+|[A-Z][a-z]*|[A-Z]+))*$/

/** Text a person reads: a name, a path, a host, an email address, a list of them. */
const READABLE = /^(?:[\p{L}\d ._,:;@/\\!?()*'"&+-]+)$/u

/** Shortest text hidden everywhere it appears. */
const LEAST_EVERYWHERE = 6

function hidden(label: string, value: string, offset: number): EnvSecret[] {
  if (value === '') return []
  return [{ label, value, offset, visibility: value.length < LEAST_EVERYWHERE || ORDINARY.test(value) ? 'beside-name' : 'secret' }]
}

/** Whether a run of characters looks random instead of written: long, unbroken, and mixing letters with digits. */
function looksRandom(value: string): boolean {
  return value.split(/[\s/\\.,:;@-]+/).some(run =>
    run.length >= 16 && /\d/.test(run) && /[a-z]/i.test(run) && !/^[a-z]+\d{1,4}$/i.test(run))
}

/**
 * Where the login of an address ends. A password may hold characters that end
 * it for a strict reader, such as a slash nobody encoded.
 * @param address - the address without its scheme.
 * @returns offset of the `@` after the login, or -1.
 */
export function loginEnd(address: string): number {
  const strict = (/^[^/?#]*/.exec(address) as RegExpExecArray)[0]
  const inside = strict.lastIndexOf('@')
  const last = address.lastIndexOf('@')
  if (last === inside) return inside
  // An address of a person in the path or a parameter, after a complete login or a host with its port.
  const complete = inside >= 0 ? /^[^?#]*[?&#][\w.-]+=[^&]*$/.test(address.slice(inside, last)) : !/^[^:]*:(?!\d+$)./.test(strict)
  return complete ? inside : last
}

/** The secret parts of an address: its password, a webhook's path, and parameters that carry a key. */
function addressSecrets(name: string, match: RegExpExecArray): EnvSecret[] {
  const [, scheme, address] = match as unknown as [string, string, string]
  const start = scheme.length
  const found: EnvSecret[] = []
  const at = loginEnd(address)
  const authority = address.slice(0, at + 1) + (/^[^/?#]*/.exec(address.slice(at + 1)) as RegExpExecArray)[0]
  const rest = address.slice(authority.length)
  if (at >= 0) {
    const colon = authority.indexOf(':')
    // A login without a password, as in a Sentry address, is the key itself.
    if (colon >= 0 && colon < at) found.push(...hidden(`${name}.password`, authority.slice(colon + 1, at), start + colon + 1))
    else if (looksRandom(authority.slice(0, at))) found.push(...hidden(`${name}.token`, authority.slice(0, at), start))
  }
  const path = start + authority.length
  if (WEBHOOK_HOST.test(authority) && rest.length > 1) return [...found, ...hidden(`${name}.token`, rest.slice(1), path + 1)]
  for (const parameter of rest.matchAll(SECRET_PARAMETER)) {
    const secret = parameter[2] as string
    found.push(...hidden(`${name}.${parameter[1] as string}`, secret, path + parameter.index + parameter[0].length - secret.length))
  }
  if (found.length === 0 && looksRandom(rest)) found.push(...hidden(`${name}.token`, rest.slice(1), path + 1))
  return found
}

/**
 * A value without what an accident put around it: spaces, quotes, its own name
 * again, or `Bearer`. These stay visible, so an agent sees and removes them.
 * @param name - the variable's name.
 * @param value - its value.
 * @returns the part that matters.
 */
export function valueCore(name: string, value: string): string {
  return value
    .replaceAll(/^[\s"'`\u2018-\u201D]+|[\s"'`\u2018-\u201D]+$/g, '')
    .replace(new RegExp(`^(?:export\\s+)?${name.replaceAll('.', '\\.')}\\s*=\\s*["'\`]?`), '')
    .replace(/^Bearer\s+/i, '')
}

/**
 * Decide which part of a value may not be shown. Whatever is not recognized as
 * a setting is hidden.
 * @param name - the variable's name.
 * @param value - its value, as a program gets it.
 * @returns the parts to hide, in order; none for a plain value.
 */
export function secretsOf(name: string, value: string): EnvSecret[] {
  const trimmed = valueCore(name, value)
  if (SETTING.test(trimmed) && !(SECRET_NAME.test(name) && !HARMLESS_NAME.test(name) && /\d{4,}/.test(trimmed))) return []
  const whole = hidden(name, trimmed, value.indexOf(trimmed))
  if (KNOWN_KEY.test(trimmed)) return whole
  const address = ADDRESS.exec(trimmed)
  if (address !== null && (address[1] !== '' || LOGIN.test(trimmed))) {
    const lead = value.indexOf(trimmed)
    return addressSecrets(name, address).map(secret => ({ ...secret, offset: secret.offset + lead }))
  }
  if (SECRET_NAME.test(name) && !HARMLESS_NAME.test(name)) return whole
  return READABLE.test(trimmed) && !looksRandom(trimmed) ? [] : whole
}

/**
 * Write a value so that every common reader gets it back unchanged.
 * @param value - the value a program should get.
 * @returns the value with the quotes it needs.
 */
export function encodeEnvValue(value: string): string {
  if (/^[\w.:/@%+=,~?&-]*$/.test(value)) return value
  if (!value.includes('\'') && !value.includes('\n')) return `'${value}'`
  return `"${value.replaceAll(/[\\"$]/g, '\\$&').replaceAll('\r', '\\r').replaceAll('\n', '\\n')}"`
}

/** An assignment inside other text, such as numbered lines or search results. */
const ASSIGNMENT_IN_TEXT = /(?<![\w$.-])([A-Z][A-Z\d_]*=)(["'`]?)([^\s"'`]+)/g

/**
 * Hide the secret values of assignments by their form alone, for the content of
 * a settings file that was not read on this machine.
 * @param text - text that quotes such a file.
 * @returns the text with labels in place of secret values.
 */
export function maskAssignments(text: string): string {
  return text.replaceAll(ASSIGNMENT_IN_TEXT, (match, lead: string, quote: string, value: string, at: number) => {
    // The host read this file and labelled the value; what else is on the line may be seen.
    const line = /^[^\n]*/.exec(text.slice(at)) as RegExpExecArray
    if (value.includes('[EnvyClock:') || line[0].includes(`[EnvyClock:${lead.slice(0, -1)}`)) return match
    let shown = ''
    let end = 0
    for (const secret of secretsOf(lead.slice(0, -1), value)) {
      shown += value.slice(end, secret.offset) + maskFor(secret.label)
      end = secret.offset + secret.value.length
    }
    return lead + quote + shown + value.slice(end)
  })
}
