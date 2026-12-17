/**
 * Model-facing `migrate_check`: the notes of a dependency's changelog between the version a
 * project used and the one now installed, read from the installed copy, with the places in the
 * project's code that use the names its breaking notes mention.
 * @module @eddym06/traceagent-tool-migrate-check
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type { FileSystem } from '@eddym06/traceagent-fs'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-system-prompt'
import { sessionWorkspacePath } from '@eddym06/traceagent-workspace-branch-view'
import {
  lookupNodePackage,
  lookupPythonPackage,
  normalizeDistribution,
  normalizePath,
  sitePackagesFolders,
  workspaceFiles,
} from '@eddym06/traceagent-tool-api-lookup'
import type { PythonFiles } from '@eddym06/traceagent-tool-api-lookup'
import { CHANGELOG_NAMES, compareVersions, mentionedNames, parseChangelog, parseVersion } from './changelog.ts'
import type { Note, Section, Version } from './changelog.ts'
import { CODE_EXTENSIONS, findPlaces, importPattern } from './usage.ts'
import type { Place } from './usage.ts'

export { CHANGELOG_NAMES, compareVersions, mentionedNames, parseChangelog, parseVersion } from './changelog.ts'
export type { Note, Section, Version } from './changelog.ts'
export { CODE_EXTENSIONS, findPlaces, importPattern } from './usage.ts'
export type { Place } from './usage.ts'

export const name = 'tool-migrate-check'
export const inject = ['tools', 'systemPrompt', 'fs']

/** Configuration for the `migrate_check` tool. */
export interface Config {
  /** Most code files read while looking for imports of the dependency. */
  maxFiles?: number
  /** Code files larger than this, in bytes, are skipped. */
  maxFileBytes?: number
  /** A changelog larger than this, in bytes, is not read. */
  maxChangelogBytes?: number
  /** Most notes listed in one result. */
  maxNotes?: number
  /** Most places in the code listed in one result. */
  maxPlaces?: number
  /** Longest note, in characters, before it is cut. */
  maxNoteChars?: number
  /** Longest line of code, in characters, before it is cut. */
  maxCodeChars?: number
  /** Folder names never searched for code, besides folders whose names start with a dot. */
  skipFolders?: string[]
  /** Folders, relative to the workspace, that may hold a Python virtual environment. */
  pythonEnvFolders?: string[]
}

export const Config: z<Config> = z.object({
  maxFiles: z.natural().min(1).default(5000),
  maxFileBytes: z.natural().min(1).default(512 * 1024),
  maxChangelogBytes: z.natural().min(1).default(4 * 1024 * 1024),
  maxNotes: z.natural().min(1).default(60),
  maxPlaces: z.natural().min(1).default(60),
  maxNoteChars: z.natural().min(20).default(300),
  maxCodeChars: z.natural().min(20).default(160),
  skipFolders: z.array(z.string()).default(['node_modules', 'dist', 'build', 'out', 'coverage', 'target', 'vendor', '__pycache__', 'venv', 'env', 'site-packages']),
  pythonEnvFolders: z.array(z.string()).default(['.venv', 'venv', 'env']),
})

type Settings = Required<Config>

/** The arguments the model passes. */
export interface MigrateCheckArgs {
  readonly package: string
  readonly from: string
  readonly to?: string
  readonly path?: string
  readonly language?: 'node' | 'python'
  readonly all?: boolean
}

/** The result value. */
export interface MigrateCheckValue {
  status: 'ok' | 'no-changelog' | 'no-entries'
  package: string
  language: 'node' | 'python'
  from: string
  to: string
  installed?: string
  changelog?: string
  places: number
  text: string
}

/** The system prompt section that tells the model when to call `migrate_check`. */
export const SECTION = `## migrate_check\n${[
  'After you upgrade a dependency, call migrate_check with the package and the version the project used before (`from`).',
  'It reads the changelog that ships with the installed copy, keeps the notes of the versions after `from` up to the installed one,',
  'marks those that say something breaks, is removed, renamed, or deprecated, and lists the lines of this project that use the names those notes mention.',
  'Fix those places first, then run the tests; a name it lists is a lead to check, not proof of a break.',
].join(' ')}`

function count(value: number, noun: string): string {
  return `${String(value)} ${noun}${value === 1 ? '' : 's'}`
}

/**
 * Check the arguments before anything is read.
 * @param args - the call arguments.
 */
export function validateMigrateCheckArgs(args: MigrateCheckArgs): void {
  if (typeof args.package !== 'string' || args.package.trim().length === 0) throw new Error('migrate_check: package must name a dependency, such as zod or requests')
  if (typeof args.from !== 'string' || parseVersion(args.from) === undefined) throw new Error('migrate_check: from must be the version the project used before, such as 3.22.4')
  if (args.to !== undefined && (typeof args.to !== 'string' || parseVersion(args.to) === undefined)) throw new Error('migrate_check: to must be a version, such as 4.1.0')
  if (args.path !== undefined && (typeof args.path !== 'string' || args.path.startsWith('/') || /^[A-Za-z]:/.test(args.path) || normalizePath(args.path.replaceAll('\\', '/')).startsWith('..'))) {
    throw new Error('migrate_check: path must be a folder inside the workspace, relative to its root')
  }
  if (args.language !== undefined && !['node', 'python'].includes(args.language)) throw new Error('migrate_check: language must be node or python')
  if (args.all !== undefined && typeof args.all !== 'boolean') throw new Error('migrate_check: all must be true or false')
}

/** The installed copy of the dependency. */
interface Installed {
  language: 'node' | 'python'
  version?: string
  /** The names to import it by: the package for Node, the top-level module for Python. */
  importName: string
  /** Folders to look for a changelog in, nearest first. */
  folders: string[]
  /** A Python distribution's METADATA file, read when no changelog file is found. */
  metadata?: string
}

async function findInstalled(files: PythonFiles, dependency: string, start: string, envFolders: readonly string[], language: MigrateCheckArgs['language']): Promise<Installed | undefined> {
  const limits = { maxFiles: 1, maxSignatureChars: 80 }
  if (language !== 'python') {
    const node = await lookupNodePackage(files, dependency, start, limits)
    if (node !== undefined) return { language: 'node', ...node.version === undefined ? {} : { version: node.version }, importName: node.name, folders: [node.folder] }
  }
  if (language === 'node') return undefined
  const python = await lookupPythonPackage(files, dependency, envFolders, limits)
  if (python === undefined) return undefined
  const top = python.module.split('.')[0] as string
  const found: Installed = { language: 'python', ...python.version === undefined ? {} : { version: python.version }, importName: top, folders: [] }
  for (const site of await sitePackagesFolders(files, envFolders)) {
    if (site !== python.sitePackages) continue
    const wanted = normalizeDistribution(dependency.split('.')[0] as string)
    // sitePackagesFolders listed this folder a moment ago.
    const distInfo = (await files.list(site) as string[]).find(entry => entry.endsWith('.dist-info') && normalizeDistribution(entry.slice(0, entry.indexOf('-'))) === wanted)
    if (distInfo !== undefined) {
      found.folders.push(`${site}/${distInfo}`)
      found.metadata = `${site}/${distInfo}/METADATA`
    }
    found.folders.push(`${site}/${top}`)
  }
  return found
}

/** The first changelog in the folders that holds version sections. */
async function readChangelog(
  files: PythonFiles, installed: Installed, dependency: string,
): Promise<{ path: string; sections: Section[] } | undefined> {
  const candidates: string[] = []
  for (const folder of installed.folders) {
    const names = (await files.list(folder) ?? []).filter(entry => CHANGELOG_NAMES.test(entry)).sort()
    candidates.push(...names.map(entry => `${folder}/${entry}`))
  }
  if (installed.metadata !== undefined) candidates.push(installed.metadata)
  for (const path of candidates) {
    const text = await files.read(path)
    if (text === undefined) continue
    const sections = parseChangelog(text, dependency)
    if (sections.length > 0) return { path, sections }
  }
  return undefined
}

/** The code files under a folder, skipping dependency, build, and hidden folders. */
async function* codeFiles(
  fs: FileSystem, base: string, rel: string, extensions: readonly string[], skip: ReadonlySet<string>, signal: AbortSignal,
): AsyncGenerator<string> {
  let entries
  try {
    entries = await fs.listDir(await fs.resolve(rel === '' ? '.' : rel, { cwd: base, signal }), signal)
  } catch {
    // A folder that cannot be listed holds nothing to search.
    return
  }
  entries.sort((left, right) => Number(left.name > right.name) - Number(left.name < right.name))
  for (const entry of entries) {
    const path = rel === '' ? entry.name : `${rel}/${entry.name}`
    if (entry.type === 'directory') {
      if (!entry.name.startsWith('.') && !skip.has(entry.name)) yield* codeFiles(fs, base, path, extensions, skip, signal)
    } else if (entry.type === 'file' && extensions.some(extension => entry.name.endsWith(extension))) {
      yield path
    }
  }
}

/** What the search for uses found. */
interface Uses {
  importing: number
  places: Place[]
  stopped: boolean
}

async function findUses(
  ctx: Context, exec: ToolExecution, base: string, start: string, installed: Installed, names: readonly string[], settings: Settings,
): Promise<Uses> {
  const code = workspaceFiles(ctx.fs, base, settings.maxFileBytes, exec.signal)
  const pattern = importPattern(installed.language, installed.importName)
  const skip = new Set([...settings.skipFolders, ...settings.pythonEnvFolders])
  const uses: Uses = { importing: 0, places: [], stopped: false }
  let seen = 0
  for await (const path of codeFiles(ctx.fs, base, start, CODE_EXTENSIONS[installed.language], skip, exec.signal)) {
    if (seen === settings.maxFiles) {
      uses.stopped = true
      break
    }
    seen += 1
    const text = await code.read(path)
    if (text === undefined || !pattern.test(text)) continue
    uses.importing += 1
    uses.places.push(...findPlaces(path, text, names, settings.maxCodeChars))
  }
  return uses
}

function importers(value: number, name: string): string {
  return `${count(value, 'file')} that import${value === 1 ? 's' : ''} ${name}`
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

function noteLines(notes: readonly Note[], max: number, maxChars: number): string[] {
  const lines = notes.slice(0, max).map(note => `- ${note.version}: ${cut(note.text, maxChars)}`)
  if (notes.length > max) lines.push(`- … and ${count(notes.length - max, 'more note')}`)
  return lines
}

/**
 * The versions of the sections in `(from, to]`, newest first, each once.
 * @param sections - the changelog's sections.
 * @param from - the version the project used.
 * @param to - the version it moved to.
 * @returns the sections in range.
 */
export function sectionsInRange(sections: readonly Section[], from: Version, to: Version): Section[] {
  const kept = new Map<string, Section>()
  for (const section of sections) {
    if (compareVersions(section.version, from) <= 0 || compareVersions(section.version, to) > 0) continue
    const known = kept.get(section.version.text)
    if (known === undefined) kept.set(section.version.text, { version: section.version, notes: [...section.notes] })
    else known.notes.push(...section.notes)
  }
  return [...kept.values()].sort((left, right) => compareVersions(right.version, left.version))
}

async function runMigrateCheck(ctx: Context, exec: ToolExecution, args: MigrateCheckArgs, settings: Settings): Promise<MigrateCheckValue> {
  validateMigrateCheckArgs(args)
  const dependency = args.package.trim()
  const where = await sessionWorkspacePath(ctx.get('workspaceBranchViews'), exec.agent?.session)
  const base = ctx.fs.processPath(await ctx.fs.resolve(where, { signal: exec.signal }))
  const start = args.path === undefined ? '' : normalizePath(args.path.replaceAll('\\', '/'))
  const envFolders = start === '' ? settings.pythonEnvFolders : [...settings.pythonEnvFolders.map(env => `${start}/${env}`), ...settings.pythonEnvFolders]
  const files = workspaceFiles(ctx.fs, base, settings.maxChangelogBytes, exec.signal)
  const installed = await findInstalled(files, dependency, start, envFolders, args.language)
  if (installed === undefined) {
    throw new Error(`migrate_check: ${dependency} is not installed here (no node_modules copy from ${start === '' ? 'the workspace root' : start} up, and no virtual environment in ${envFolders.join(', ')} has it). Install the new version first, or pass path for a package of a monorepo.`)
  }
  const from = parseVersion(args.from) as Version
  const toText = args.to ?? installed.version
  if (toText === undefined) throw new Error(`migrate_check: the installed ${dependency} states no version; pass to`)
  const to = parseVersion(toText) as Version
  if (compareVersions(from, to) >= 0) throw new Error(`migrate_check: from (${from.text}) must be older than to (${to.text})`)
  const installedVersion = installed.version === undefined ? undefined : parseVersion(installed.version)
  const base_value = {
    package: dependency,
    language: installed.language,
    from: from.text,
    to: to.text,
    ...installed.version === undefined ? {} : { installed: installed.version },
  }
  const arrow = `${dependency} ${from.text} → ${to.text}${args.to === undefined ? ' (the installed version)' : ''}`
  const lines: string[] = []
  if (args.to !== undefined && installedVersion !== undefined && compareVersions(to, installedVersion) > 0) {
    lines.push(`The installed copy is ${installedVersion.text}, older than ${to.text}, so its changelog stops at ${installedVersion.text}. Install ${to.text} first for the newer notes.`)
  }
  const changelog = await readChangelog(files, installed, dependency)
  if (changelog === undefined) {
    const looked = installed.folders.join(', ')
    return {
      ...base_value,
      status: 'no-changelog',
      places: 0,
      text: [
        `migrate_check: ${arrow}. The installed copy ships no changelog (looked for CHANGELOG, CHANGES, HISTORY, NEWS, and RELEASES files in ${looked}${installed.metadata === undefined ? '' : ' and its METADATA'}).`,
        ...lines,
        `Read its release notes for the versions after ${from.text}, then call api_lookup for the names this project uses.`,
      ].join('\n'),
    }
  }
  const header = `migrate_check: ${arrow}; notes from ${changelog.path}.`
  const inRange = sectionsInRange(changelog.sections, from, to)
  if (inRange.length === 0) {
    const versions = changelog.sections.map(section => section.version).sort(compareVersions)
    return {
      ...base_value,
      status: 'no-entries',
      changelog: changelog.path,
      places: 0,
      text: [
        header,
        ...lines,
        `The changelog has no entry after ${from.text} up to ${to.text}; its versions run from ${(versions[0] as Version).text} to ${(versions.at(-1) as Version).text}.`,
      ].join('\n'),
    }
  }

  const notes = inRange.flatMap(section => section.notes)
  const breaking = notes.filter(note => note.breaking)
  const others = notes.filter(note => !note.breaking)
  const names = [...new Set(breaking.flatMap(note => mentionedNames(note.text, dependency)))]
  const uses = names.length === 0
    ? { importing: 0, places: [], stopped: false }
    : await findUses(ctx, exec, base, start, installed, names, settings)
  const shown = inRange.slice(0, 12).map(section => section.version.text)
  const versionList = `${shown.join(', ')}${inRange.length > shown.length ? `, and ${String(inRange.length - shown.length)} more` : ''}`
  lines.unshift(header)
  lines.push(`${count(inRange.length, 'version')} in range (${versionList}): ${count(notes.length, 'note')}, ${String(breaking.length)} of them about something that breaks, is removed, renamed, or deprecated.`)

  if (names.length > 0) {
    lines.push('')
    const language = installed.language === 'node' ? 'JavaScript or TypeScript' : 'Python'
    if (uses.importing === 0) {
      lines.push(`No ${language} file here imports ${installed.importName}, so no code was matched against the ${count(names.length, 'name')} those notes mention.`)
    } else if (uses.places.length === 0) {
      lines.push(`None of the ${importers(uses.importing, installed.importName)} uses a name those notes mention (${names.join(', ')}).`)
    } else {
      const fileCount = new Set(uses.places.map(place => place.path)).size
      lines.push(`Code that uses a name those notes mention: ${count(uses.places.length, 'place')} in ${String(fileCount)} of the ${importers(uses.importing, installed.importName)}.`)
      for (const place of uses.places.slice(0, settings.maxPlaces)) {
        lines.push(`- ${place.path}:${String(place.line)} (${place.names.map(item => `\`${item}\``).join(', ')}): ${place.code}`)
      }
      if (uses.places.length > settings.maxPlaces) lines.push(`- … and ${count(uses.places.length - settings.maxPlaces, 'more place')}`)
    }
    if (uses.stopped) lines.push(`Stopped after ${count(settings.maxFiles, 'code file')}; some uses may be missing. Pass path to search one folder.`)
  }
  if (breaking.length > 0) {
    lines.push('', 'Notes about something that breaks or goes away, newest first:', ...noteLines(breaking, settings.maxNotes, settings.maxNoteChars))
  }
  if (others.length > 0) {
    if (args.all === true) lines.push('', 'Other notes, newest first:', ...noteLines(others, settings.maxNotes, settings.maxNoteChars))
    else lines.push('', `${count(others.length, 'other note')} in range ${others.length === 1 ? 'is' : 'are'} not shown; pass all: true to list them.`)
  }
  return { ...base_value, status: 'ok', changelog: changelog.path, places: uses.places.length, text: lines.join('\n') }
}

/**
 * Register the `migrate_check` tool and its guidance.
 * @param ctx - plugin context.
 * @param config - validated configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Settings

  ctx.systemPrompt.section({
    name: 'tool:migrate_check',
    order: ctx.systemPrompt.getSectionOrder('TOOL_MIGRATE_CHECK'),
    text: SECTION,
  })

  ctx.tools.register(defineTool({
    name: 'migrate_check',
    description: 'After a dependency upgrade: the changelog notes between the old version and the installed one, read from the installed copy, the ones that say something breaks or goes away, and the lines of this project that use the names those notes mention.',
    parameters: {
      package: { type: 'string', required: true, description: 'The dependency: a Node package (zod, @scope/name) or a Python distribution (requests).' },
      from: { type: 'string', required: true, description: 'The version the project used before the upgrade, such as 3.22.4.' },
      to: { type: 'string', description: 'The version it moved to; default the installed version.' },
      path: { type: 'string', description: 'A folder inside the workspace to look from and search (for a package of a monorepo); default the workspace root.' },
      language: { type: 'string', enum: ['node', 'python'], description: 'Look only for a Node or only for a Python package; by default Node is tried first.' },
      all: { type: 'boolean', description: 'Also list the notes that do not say something breaks or goes away.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', required: true, enum: ['ok', 'no-changelog', 'no-entries'] },
          package: { type: 'string', required: true },
          language: { type: 'string', required: true, enum: ['node', 'python'] },
          from: { type: 'string', required: true },
          to: { type: 'string', required: true },
          installed: { type: 'string' },
          changelog: { type: 'string' },
          text: { type: 'string', required: true },
          places: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    presentCall: (args: unknown) => {
      const { package: dependency, from, to } = args as MigrateCheckArgs
      return { card: 'generic', title: `migrate_check: ${dependency} ${from} → ${to ?? 'installed'}`, kind: 'read' }
    },
    async execute(args: MigrateCheckArgs, exec) {
      return await runMigrateCheck(ctx, exec, args, settings)
    },
  }))
}
