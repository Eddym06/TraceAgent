/**
 * The `.env` files of the workspaces in use: which files they are, what in them
 * is secret, and the labelled spelling in which an agent reads and edits them.
 * The files keep their real values on disk, because the programs that read them
 * need those; only what leaves the host is labelled.
 * @module @eddym06/traceagent-envylock/envfiles
 */

import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { diagnose, repaired } from './diagnose.ts'
import type { EnvProblem } from './diagnose.ts'
import { encodeEnvValue, parseEnv, secretsOf } from './dotenv.ts'
import type { EnvPair } from './dotenv.ts'
import { maskFor } from './redact.ts'
import type { NamedValue, RedactedValue } from './redact.ts'

/** Folders no person keeps settings in, or that hold copies of other people's. */
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set([
  'node_modules', '.git', '.hg', '.svn', '.venv', 'venv', '__pycache__', '.next', '.nuxt', '.turbo', '.cache', 'coverage', 'target', '.gradle',
])

/** Folders one search visits; a larger workspace is still covered by the files its commands name. */
const MAX_FOLDERS = 20_000

/** Largest file taken for a settings file. */
const MAX_FILE_BYTES = 1024 * 1024

/** How many times its own duration a search nothing asked for waits before the next one. */
const SEARCH_SHARE = 50

const ENV_FILE = /^(?:\.env(?:[.-][\w.-]+)?|[\w.-]+\.env|\.envrc|\.dev\.vars(?:\.[\w-]+)?)$/i
const TEMPLATE_FILE = /(?:^|[._-])(?:example|sample|template|dist|defaults?|schema)(?=$|[._-])/i

/** A path in a command or a result whose last part looks like a settings file. */
const NAMED_FILE = /[^\s"'`<>|;&()=,[\]{}]*(?:\.env\b[\w.-]*|\.envrc\b|\.dev\.vars\b[\w.-]*)/gi

/** A wildcard that can match a settings file without naming it, such as `.*` or `.e*`. */
const HIDDEN_WILDCARD = /(?<![\w.*?\]])\.(?:en?)?[*?[]/i

/** Ending of a label that stands for the value without the characters that spoil it. */
const REPAIRED = '|repaired'

/** Templates that say which variables a settings file needs. */
const TEMPLATES = ['.env.example', '.env.sample', '.env.template', '.env.dist', 'env.example', 'example.env']

const LABEL = /\[EnvyLock:([^\]\n]+)\]/g

/**
 * Whether a file holds settings whose values an agent may not see. A template,
 * such as `.env.example`, is meant to be read.
 * @param path - the file.
 * @returns whether its values are labelled.
 */
export function isEnvFile(path: string): boolean {
  const name = basename(path.replaceAll('\\', '/'))
  return ENV_FILE.test(name) && !TEMPLATE_FILE.test(name)
}

/**
 * Whether a text names a settings file.
 * @param text - a call's arguments or its result.
 * @returns whether one of its words is the path of such a file.
 */
export function namesEnvFile(text: string): boolean {
  return namedFiles(text).length > 0
}

/** Whether a file lies in a folder, at any depth. */
function insideFolder(folder: string, path: string): boolean {
  const way = relative(folder, path)
  return !way.startsWith('..') && !isAbsolute(way)
}

function namedFiles(text: string): string[] {
  return [...new Set([...text.matchAll(NAMED_FILE)].map(match => match[0]))].filter(isEnvFile)
}

/** One hidden part of a file. */
interface LabelledPart {
  readonly path: string
  /** The variable the part belongs to. */
  readonly variable: string
  readonly line: number
  /** Offsets of the part in the file. */
  readonly start: number
  readonly end: number
  readonly label: string
  /** The part as written in the file, and as a program gets it. */
  readonly raw: string
  readonly value: string
  readonly everywhere: boolean
}

/** What a label stands for. */
export interface LabelledValue {
  readonly value: string
  /** The value as its own file writes it, when it comes from the file being edited. */
  readonly raw?: string
  /** The file it comes from; absent for a value of the vault. */
  readonly path?: string
}

/** What is wrong in one file. */
export interface EnvFileReport {
  readonly path: string
  /** The file relative to its workspace. */
  readonly name: string
  readonly problems: readonly (EnvProblem & { readonly repair?: string })[]
}

/** Failure to turn a labelled text back into a file. */
export class EnvLabelError extends Error {}

interface KnownFile {
  readonly text: string
  /** Identity of the file on disk the text came from; absent for a text that is about to be written. */
  readonly stamp?: string
  readonly parts: readonly LabelledPart[]
}

/** Finds, remembers, and labels the settings files of the workspaces in use. */
export class EnvFiles {
  private files = new Map<string, KnownFile>()
  /** What each label stands for now. */
  private labels = new Map<string, LabelledValue>()
  /** Values that left their file while this process runs, which a program started earlier may still print. */
  private readonly retired = new Map<string, RedactedValue>()
  /** Workspace folders in use, as given and as the disk names them. */
  private readonly roots = new Map<string, string>()
  private readonly nextSearch = new Map<string, number>()

  /**
   * @param vault - the current vault values by name; a label never names two values.
   * @param changed - called when the values to hide changed.
   */
  constructor(private readonly vault: () => ReadonlyMap<string, string>, private readonly changed: () => void) {}

  /**
   * Bring the known files up to date. The workspace folder itself is looked at
   * every time; the folders below it wait after a search that took long.
   * @param root - workspace folder; empty for a session without one.
   * @param hint - text that may name settings files: a call's arguments or its result.
   */
  async refresh(root: string, hint: string): Promise<void> {
    const named = namedFiles(hint)
    const paths = new Set(this.files.keys())
    const add = async (path: string): Promise<void> => {
      // One name per file, whichever link or spelling leads to it.
      const real = await realpath(path).catch(() => undefined)
      if (real !== undefined) paths.add(real)
    }
    await Promise.all(named.map(path => add(isAbsolute(path) ? path : resolve(root, path))))
    if (root !== '') {
      if (!this.roots.has(root)) this.roots.set(root, await realpath(root).catch(() => root))
      const deep = named.length > 0 || HIDDEN_WILDCARD.test(hint) || Date.now() >= (this.nextSearch.get(root) ?? 0)
      const started = Date.now()
      await Promise.all((await search(root, deep ? MAX_FOLDERS : 1)).map(add))
      const ended = Date.now()
      if (deep) this.nextSearch.set(root, ended + (ended - started) * SEARCH_SHARE)
    }
    const loaded = await Promise.all([...paths].map(async path => [path, await this.load(path)] as const))
    if (loaded.every(([path, file]) => this.files.get(path) === file)) return
    this.adopt(new Map(loaded.flatMap(([path, file]) => file === undefined ? [] : [[path, file]])))
  }

  /**
   * List what to hide wherever it appears.
   * @returns the values, with those that left their file last.
   */
  everywhere(): RedactedValue[] {
    const current = this.parts().filter(part => part.everywhere).flatMap(({ label, raw, value }) =>
      [...new Set([value, raw])].map((text): RedactedValue => ({ name: label, value: text })))
    return [...current, ...this.retired.values()]
  }

  /**
   * List what to hide only beside its name.
   * @returns the values and their variables.
   */
  besideName(): NamedValue[] {
    return this.parts().filter(part => !part.everywhere).map(({ label, raw, variable }) => ({ name: label, value: raw, variable }))
  }

  /**
   * Show a file with labels in place of its secret values.
   * @param path - the file.
   * @param text - its content.
   * @returns the labelled content.
   */
  show(path: string, text: string): string {
    let shown = ''
    let at = 0
    for (const part of this.know(path, text)) {
      shown += text.slice(at, part.start) + maskFor(part.label)
      at = part.end
    }
    return shown + text.slice(at)
  }

  /**
   * Find what the labels of a text stand for.
   * @param path - the file the text is for.
   * @param stored - its current content.
   * @param shown - its new labelled content.
   * @returns each label in the text, with its value and origin.
   * @throws {EnvLabelError} for a label nothing is known under.
   */
  resolve(path: string, stored: string, shown: string): Map<string, LabelledValue> {
    const own = new Map(this.know(path, stored).map(part => [part.label, part]))
    return new Map(labelsIn(shown).map((label) => {
      const base = label.endsWith(REPAIRED) ? label.slice(0, -REPAIRED.length) : label
      const known = own.get(base) ?? this.lookup(base)
      if (known !== undefined && base === label) return [label, known]
      if (known !== undefined) {
        const { path: origin } = known
        return [label, { value: repaired(known.value, /\.password\b/.test(base)), ...origin === undefined ? {} : { path: origin } }]
      }
      throw new EnvLabelError(
        `nothing is stored under ${maskFor(label)}; copy the label exactly as the file shows it, or ask for the value with envylock_request`,
      )
    }))
  }

  /**
   * Put the real values back into an edited file. A value whose place did not
   * change is written back character by character; a moved one is quoted for its
   * new place.
   * @param path - the file.
   * @param stored - its current content.
   * @param shown - its new labelled content.
   * @returns the content to write.
   * @throws {EnvLabelError} for an unknown label, or one that is not part of a value.
   */
  store(path: string, stored: string, shown: string): string {
    const values = this.resolve(path, stored, shown)
    const plain = (label: string): LabelledValue => values.get(label) as LabelledValue
    let text = shown
    for (const pair of parseEnv(shown).reverse()) {
      const written = shown.slice(pair.start, pair.end)
      if (labelsIn(written).length === 0) continue
      const wanted = pair.value.replaceAll(LABEL, (_match, label: string) => plain(label).value)
      const same = written.replaceAll(LABEL, (_match, label: string) => plain(label).raw ?? plain(label).value)
      const fits = parseEnv(`X=${pair.quote}${same}${pair.quote}`)
      const quotes = pair.quote.length
      text = fits.length === 1 && fits[0]?.value === wanted
        ? text.slice(0, pair.start) + same + text.slice(pair.end)
        : text.slice(0, pair.start - quotes) + encodeEnvValue(wanted) + text.slice(pair.end + quotes)
    }
    const [outside] = labelsIn(text)
    if (outside !== undefined) throw new EnvLabelError(`${maskFor(outside)} stands outside a value; use a label only as the value of NAME=`)
    // Known before it is on disk, so nothing that reads the new file can show it.
    this.know(path, text)
    return text
  }

  /**
   * Whether a known file belongs to a workspace.
   * @param root - workspace folder.
   * @param path - the file.
   * @returns whether the workspace holds it; false for a session without one.
   */
  holds(root: string, path: string): boolean {
    const real = this.roots.get(root)
    return real !== undefined && insideFolder(real, path)
  }

  /** Label everything again after the vault changed, because its names come first. */
  relabel(): void {
    this.adopt(this.files)
  }

  /**
   * Check the files of a workspace.
   * @param root - workspace folder.
   * @returns each file with its findings; a finding the host can repair names the label that does it.
   */
  async check(root: string): Promise<EnvFileReport[]> {
    const mine = [...this.files].filter(([path]) => this.holds(root, path))
    return await Promise.all(mine.map(async ([path, file]): Promise<EnvFileReport> => {
      const texts = await Promise.all(TEMPLATES.map(name => readFile(join(dirname(path), name), 'utf8').catch(() => '')))
      const template = parseEnv(texts.find(text => text !== '') ?? '')
      return {
        path,
        name: relative(this.roots.get(root) as string, path).replaceAll('\\', '/'),
        problems: diagnose(parseEnv(file.text), file.text, template).map((problem) => {
          const part = file.parts.find(({ line }) => line === problem.line)
          return part === undefined || problem.remedy !== 'repair' ? problem : { ...problem, repair: maskFor(`${part.label}${REPAIRED}`) }
        }),
      }
    }))
  }

  /**
   * Find the value of a label.
   * @param label - the text between `[EnvyLock:` and `]`.
   * @returns its value and origin, or undefined.
   */
  lookup(label: string): LabelledValue | undefined {
    const value = this.vault().get(label)
    return value === undefined ? this.labels.get(label) : { value }
  }

  /**
   * List the labels of a text that stand for a value.
   * @param text - any text.
   * @returns the known labels in it.
   */
  labelsKnownIn(text: string): string[] {
    return labelsIn(text).filter(label => this.lookup(label) !== undefined)
  }

  private parts(): LabelledPart[] {
    return [...this.files.values()].flatMap(file => file.parts)
  }

  /** The labelled parts of a text that is, or is about to be, the content of a file. */
  private know(path: string, text: string): readonly LabelledPart[] {
    if (this.files.get(path)?.text !== text) this.adopt(new Map([...this.files, [path, { text, parts: [] }]]))
    return (this.files.get(path) as KnownFile).parts
  }

  private async load(path: string): Promise<KnownFile | undefined> {
    try {
      const info = await stat(path, { bigint: true })
      if (!info.isFile() || info.size > MAX_FILE_BYTES) return undefined
      const stamp = `${String(info.mtimeNs)}:${String(info.size)}:${String(info.ino)}`
      const known = this.files.get(path)
      return known?.stamp === stamp ? known : { text: await readFile(path, 'utf8'), stamp, parts: [] }
    } catch {
      // Gone, or closed to this user, and then to every tool as well.
      return undefined
    }
  }

  /** Make a set of files current and label all of them again, so that labels depend on the files alone. */
  private adopt(files: ReadonlyMap<string, KnownFile>): void {
    for (const { label, raw, value, everywhere } of this.parts()) {
      if (everywhere) for (const text of [value, raw]) this.retired.set(text, { name: label, value: text })
    }
    this.labels = new Map()
    this.files = new Map()
    // Short paths first, so the main file of a project gets the plain labels.
    const ordered = [...files].sort(([left], [right]) => left.length - right.length || left.localeCompare(right))
    for (const [path, file] of ordered) this.files.set(path, { ...file, parts: this.label(path, file.text) })
    this.changed()
  }

  private label(path: string, text: string): LabelledPart[] {
    const mine = new Set<string>()
    return parseEnv(text).flatMap(pair => secretsOf(pair.name, text.slice(pair.start, pair.end)).map((secret): LabelledPart => {
      const raw = secret.value
      const value = pair.quote === '"' ? (parseEnv(`X="${raw}"`)[0] as EnvPair).value : raw
      const label = this.labelFor(secret.label, value, path, mine)
      mine.add(secret.label)
      const start = pair.start + secret.offset
      return { path, variable: pair.name, line: pair.line, start, end: start + raw.length, label, raw, value, everywhere: secret.visibility === 'secret' }
    }))
  }

  /** The first free label for a value: its name, its name and file, then a number. The same value keeps the same label. */
  private labelFor(base: string, value: string, path: string, mine: ReadonlySet<string>): string {
    const home = [...this.roots.values()].filter(root => insideFolder(root, path)).sort((left, right) => right.length - left.length)[0]
    const place = (home === undefined ? basename(path) : relative(home, path)).replaceAll('\\', '/')
    for (let count = 1; ; count += 1) {
      const number = count === 1 ? '' : `#${String(count)}`
      for (const label of mine.has(base) ? [`${base}${number}`] : [`${base}${number}`, `${base}@${place}${number}`]) {
        const known = this.lookup(label)
        if (known !== undefined && known.value !== value) continue
        if (known === undefined) this.labels.set(label, { value, path })
        return label
      }
    }
  }
}

/** The labels a text holds. */
function labelsIn(text: string): string[] {
  return [...text.matchAll(LABEL)].map(match => match[1] as string)
}

/** Find the settings files in a folder and below it, without following links, until `limit` folders were visited. */
async function search(root: string, limit: number): Promise<string[]> {
  const found: string[] = []
  let level = [root]
  let visited = 0
  while (level.length > 0 && visited < limit) {
    visited += level.length
    const listings = await Promise.all(level.map(async folder => ({
      folder, entries: await readdir(folder, { withFileTypes: true }).catch(() => []),
    })))
    level = []
    for (const { folder, entries } of listings) {
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!SKIPPED_FOLDERS.has(entry.name)) level.push(join(folder, entry.name))
        } else if (isEnvFile(entry.name)) {
          found.push(join(folder, entry.name))
        }
      }
    }
  }
  return found
}
