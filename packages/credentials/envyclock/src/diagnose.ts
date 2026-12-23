/**
 * What is wrong with the values of a `.env` file, said without showing them.
 * Each finding rests on the text alone; whether a service accepts a key is
 * another question, which only the service can answer.
 * @module @eddym06/traceagent-envyclock/diagnose
 */

import { loginEnd, secretsOf, valueCore } from './dotenv.ts'
import type { EnvPair } from './dotenv.ts'

/** One finding about one variable. */
export interface EnvProblem {
  readonly variable: string
  /** Line of the variable; 0 for one that is missing. */
  readonly line: number
  /** What is wrong, in words that hold nothing of the value. */
  readonly problem: string
  /** Who can put it right: an edit with labels, a repair by the host, or the user, who has the real value. */
  readonly remedy: 'edit' | 'repair' | 'user'
}

/** What keys of one service look like. */
interface KeyFormat {
  readonly service: string
  /** Names the variable of such a key has. */
  readonly names: RegExp
  /** The public start of such a key. */
  readonly prefix: RegExp
  /** How that start is written in a message. */
  readonly start: string
  /** Total length, for services whose keys all have the same one. */
  readonly length?: number
}

/** Formats whose start is specific, the longer start first where one contains another. */
const FORMATS: readonly KeyFormat[] = [
  { service: 'Anthropic', names: /ANTHROPIC|CLAUDE/, prefix: /^sk-ant-/, start: 'sk-ant-' },
  { service: 'OpenRouter', names: /OPENROUTER/, prefix: /^sk-or-/, start: 'sk-or-' },
  { service: 'Stripe', names: /STRIPE.*(?:SECRET|KEY)(?!.*(?:PUBLI|WEBHOOK))/, prefix: /^[sr]k_(?:live|test)_/, start: 'sk_live_ or sk_test_' },
  { service: 'Stripe webhook', names: /STRIPE.*WEBHOOK/, prefix: /^whsec_/, start: 'whsec_' },
  { service: 'Groq', names: /GROQ/, prefix: /^gsk_/, start: 'gsk_', length: 56 },
  { service: 'GitHub', names: /GITHUB|(?:^|_)GH_/, prefix: /^(?:gh[pousr]_|github_pat_)/, start: 'ghp_ or github_pat_' },
  { service: 'GitLab', names: /GITLAB/, prefix: /^glpat-/, start: 'glpat-' },
  { service: 'Slack', names: /SLACK.*TOKEN/, prefix: /^xox[a-z]-|^xapp-/, start: 'xoxb-' },
  { service: 'Google', names: /GEMINI|GOOGLE.*API_KEY/, prefix: /^AIza/, start: 'AIza', length: 39 },
  { service: 'AWS', names: /AWS_ACCESS_KEY_ID/, prefix: /^(?:AKIA|ASIA)/, start: 'AKIA', length: 20 },
  { service: 'Resend', names: /RESEND/, prefix: /^re_/, start: 're_' },
  { service: 'SendGrid', names: /SENDGRID/, prefix: /^SG\./, start: 'SG.', length: 69 },
  { service: 'Hugging Face', names: /HUGGING|(?:^|_)HF_/, prefix: /^hf_/, start: 'hf_', length: 37 },
  { service: 'npm', names: /NPM.*TOKEN/, prefix: /^npm_/, start: 'npm_', length: 40 },
  { service: 'OpenAI', names: /OPENAI/, prefix: /^sk-(?!ant-|or-)/, start: 'sk-' },
]

/** A GitHub classic token has a fixed length; the newer kind does not. */
const GITHUB_CLASSIC = /^gh[pousr]_/
const GITHUB_CLASSIC_LENGTH = 40

const PLACEHOLDER = new RegExp(`^(?:${[
  '<.*>', '\\[.*\\]', 'x{3,}', '\\.{3}', '(?:your|my|tu|mi)[-_ ].*', '.*(?:change|replace)[-_ ]?me', '.*placeholder', '.*[-_ ]here', '.*cambiar?me',
  '.*aqu[ií]', 'todo', 'tbd', 'example', 'ejemplo', 'secret', 'password',
].join('|')})$`, 'i')
const INVISIBLE = /[\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF]/
const CURLY_QUOTES = /[\u2018\u2019\u201C\u201D]/

/** Letters of other alphabets that look like Latin ones, and typographic dashes, inside something that is otherwise a key. */
const LOOKALIKE = /^[\w.-]*[\u0370-\u04FF\u2010-\u2015\u2212\uFF00-\uFF5E][\w.\-\u0370-\u04FF\u2010-\u2015\u2212\uFF00-\uFF5E]*$/

function formatOf(value: string): KeyFormat | undefined {
  return FORMATS.find(format => format.prefix.test(value))
}

function difference(actual: number, expected: number): string {
  const count = Math.abs(actual - expected)
  return `${String(count)} ${count === 1 ? 'character' : 'characters'} ${actual < expected ? 'short, so part of it is missing' : 'too long, so something was added'}`
}

/** What is wrong with one live value. */
function valueProblems(pair: EnvPair, raw: string): Omit<EnvProblem, 'variable' | 'line'>[] {
  const { name, value, unclosed } = pair
  const found: Omit<EnvProblem, 'variable' | 'line'>[] = []
  if (unclosed) return [{ problem: 'its opening quote is never closed', remedy: 'edit' }]
  if (value === '') return []
  const key = valueCore(name, value)
  if (value !== value.trim()) found.push({ problem: 'there are spaces at the start or the end of the value', remedy: 'edit' })
  if (/^["'`].*["'`]$/s.test(value.trim())) found.push({ problem: 'the quotes are part of the value', remedy: 'edit' })
  if (CURLY_QUOTES.test(raw)) found.push({ problem: 'it has curly quotes, which programs take as part of the value', remedy: 'edit' })
  if (new RegExp(`^["'\\s]*(?:export\\s+)?${name.replaceAll('.', '\\.')}\\s*=`).test(value)) found.push({ problem: 'the name is written again inside the value', remedy: 'edit' })
  if (/^["'\s]*Bearer\s/i.test(value)) found.push({ problem: 'it starts with "Bearer", which programs usually add themselves', remedy: 'edit' })
  if (INVISIBLE.test(value)) found.push({ problem: 'it holds invisible characters', remedy: 'repair' })
  // An ordinary setting may read like a placeholder, or be written in another alphabet.
  const secret = secretsOf(name, value).length > 0
  if (secret && PLACEHOLDER.test(key)) return [...found, { problem: 'it is still a placeholder', remedy: 'user' }]
  const visible = key.replaceAll(new RegExp(INVISIBLE.source, 'g'), '')
  if (secret && LOOKALIKE.test(visible)) found.push({ problem: 'it holds letters or dashes that only look like the usual ones, so it was probably not copied from the service itself', remedy: 'user' })
  const own = FORMATS.find(format => format.names.test(name.toUpperCase()))
  const actual = formatOf(visible.replaceAll(/\s/g, ''))
  if (actual !== undefined) {
    if (/\s/.test(visible)) found.push({ problem: 'there is a space or a line break inside the key', remedy: 'repair' })
    if (own !== undefined && own.service !== actual.service) {
      found.push({ problem: `it is a ${actual.service} key, and the name asks for one of ${own.service}`, remedy: 'user' })
    }
    const length = actual.service === 'GitHub' && GITHUB_CLASSIC.test(visible) ? GITHUB_CLASSIC_LENGTH : actual.length
    const size = visible.replaceAll(/\s/g, '').length
    if (length !== undefined && size !== length) found.push({ problem: `it is ${difference(size, length)}`, remedy: 'user' })
  } else if (own !== undefined) {
    found.push({ problem: `${own.service} keys start with ${own.start}, and this one does not, so it is another kind of value or its start is missing`, remedy: 'user' })
  }
  return [...found, ...addressProblems(value)]
}

/** Characters of a password that change the meaning of the address around it. */
const UNENCODED = /[@/?#\s[\]]|%(?![\dA-F]{2})/i

/** What is wrong with an address that holds a login. */
function addressProblems(value: string): Omit<EnvProblem, 'variable' | 'line'>[] {
  const address = /^[a-z][a-z\d+.-]*:\/\/(.*)$/i.exec(value)?.[1] ?? ''
  const login = address.slice(0, Math.max(0, loginEnd(address)))
  return login.includes(':') && UNENCODED.test(login.slice(login.indexOf(':') + 1))
    ? [{ problem: 'the password in the address holds characters that must be percent-encoded', remedy: 'repair' }]
    : []
}

/**
 * Check the assignments of one file.
 * @param pairs - its assignments.
 * @param text - its content.
 * @param template - the assignments of its template, such as `.env.example`, when there is one.
 * @returns the findings, in file order.
 */
export function diagnose(pairs: readonly EnvPair[], text: string, template: readonly EnvPair[] = []): EnvProblem[] {
  const live = pairs.filter(pair => !pair.commented)
  const last = new Map(live.map(pair => [pair.name, pair]))
  const found = live.flatMap((pair): EnvProblem[] => {
    const winner = last.get(pair.name) as EnvPair
    const problems = valueProblems(pair, text.slice(pair.start, pair.end))
      .map(problem => ({ ...problem, variable: pair.name, line: pair.line }))
    return winner === pair
      ? problems
      : [...problems, { variable: pair.name, line: pair.line, problem: `it is set again on line ${String(winner.line)}, and most programs use only one of the two`, remedy: 'edit' }]
  })
  for (const pair of swapped([...last.values()])) {
    // One finding instead of one per name.
    for (const { name } of pair) found.splice(found.findIndex(({ variable, problem }) => variable === name && problem.startsWith('it is a ')), 1)
    found.push({ variable: pair[0].name, line: pair[0].line, problem: `its value and the one of ${pair[1].name} are swapped`, remedy: 'edit' })
  }
  for (const { name } of template.filter(pair => !pair.commented)) {
    const own = last.get(name)
    if (own === undefined) found.push({ variable: name, line: 0, problem: 'the template asks for it and it is missing', remedy: 'user' })
    else if (own.value === '') found.push({ variable: name, line: own.line, problem: 'it is empty', remedy: 'user' })
  }
  return found
}

/** Pairs of variables each of which holds a key of the other one's service. */
function swapped(pairs: readonly EnvPair[]): [EnvPair, EnvPair][] {
  const facts = pairs.flatMap((pair) => {
    const own = FORMATS.find(format => format.names.test(pair.name.toUpperCase()))
    const actual = formatOf(valueCore(pair.name, pair.value))
    return own === undefined || actual === undefined || own === actual ? [] : [{ pair, own, actual }]
  })
  return facts.flatMap((left, index) => facts.slice(index + 1)
    .filter(right => right.own === left.actual && right.actual === left.own)
    .map((right): [EnvPair, EnvPair] => [left.pair, right.pair]))
}

/**
 * Put right what an edit with labels cannot reach: characters inside a hidden value.
 * @param value - the value.
 * @param password - whether it is the password of an address.
 * @returns the repaired value; the same text when there is nothing to repair.
 */
export function repaired(value: string, password: boolean): string {
  const clean = value.replaceAll(new RegExp(INVISIBLE.source, 'g'), '')
  const joined = clean.replaceAll(/\s/g, '')
  if (formatOf(joined) !== undefined && !clean.includes('-----')) return joined
  return password ? clean.replaceAll(new RegExp(UNENCODED.source, 'gi'), encodeURIComponent) : clean
}
