/**
 * Turns a walk into the map `scout` returns: languages, manifests and their scripts, packages,
 * entry points, docs, CI, and a folder tree with file counts.
 * @module @eddym06/traceagent-tool-scout/src/map
 */

import { joinPath } from './walk.ts'
import type { Walk, WalkedFolder } from './walk.ts'

/** Reads a file by path relative to the map's root; `undefined` when it cannot be read or is too large. */
export type FileReader = (relativePath: string) => Promise<string | undefined>

/** Limits on what the map lists. */
export interface MapLimits {
  /** Most child folders listed under one folder in the tree. */
  maxChildren: number
  /** Most packages listed. */
  maxPackages: number
  /** Folder levels the tree shows. */
  treeDepth: number
}

/** Languages by file extension; files with other extensions are not counted. */
export const LANGUAGES: Readonly<Record<string, string>> = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript',
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', pyi: 'Python', ipynb: 'Jupyter',
  rs: 'Rust', go: 'Go', java: 'Java', kt: 'Kotlin', kts: 'Kotlin', scala: 'Scala',
  cs: 'C#', fs: 'F#', vb: 'Visual Basic',
  c: 'C', h: 'C/C++ header', cpp: 'C++', cc: 'C++', cxx: 'C++', hpp: 'C++', hh: 'C++',
  ino: 'Arduino', v: 'Verilog', sv: 'SystemVerilog', svh: 'SystemVerilog', vhd: 'VHDL', vhdl: 'VHDL',
  swift: 'Swift', m: 'Objective-C/MATLAB', mm: 'Objective-C++', dart: 'Dart',
  rb: 'Ruby', php: 'PHP', lua: 'Lua', pl: 'Perl', r: 'R', jl: 'Julia', ex: 'Elixir', exs: 'Elixir',
  hs: 'Haskell', ml: 'OCaml', clj: 'Clojure', zig: 'Zig', nim: 'Nim', sol: 'Solidity',
  sh: 'Shell', bash: 'Shell', zsh: 'Shell', ps1: 'PowerShell', psm1: 'PowerShell', bat: 'Batch', cmd: 'Batch',
  html: 'HTML', css: 'CSS', scss: 'SCSS', less: 'Less', vue: 'Vue', svelte: 'Svelte', astro: 'Astro',
  sql: 'SQL', proto: 'Protocol Buffers', graphql: 'GraphQL', tf: 'Terraform',
  md: 'Markdown', mdx: 'Markdown', rst: 'reStructuredText', tex: 'TeX',
}

/** Manifest file names that describe a package or a build. */
const PACKAGE_MANIFESTS = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod'] as const

/** Other root files worth naming when present. */
const ROOT_MARKERS = [
  'pnpm-workspace.yaml', 'lerna.json', 'nx.json', 'turbo.json', 'deno.json', 'bun.lockb',
  'requirements.txt', 'setup.py', 'Pipfile', 'environment.yml', 'Gemfile', 'composer.json',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'CMakeLists.txt', 'meson.build',
  'Makefile', 'justfile', 'Taskfile.yml', 'platformio.ini', 'Dockerfile', 'docker-compose.yml', 'compose.yaml',
  'tsconfig.json', 'vite.config.ts', 'next.config.js', 'electron-builder.yml', '.gitlab-ci.yml',
  'azure-pipelines.yml', 'Jenkinsfile',
] as const

/** Docs and agent instructions worth naming at the root. */
const ROOT_DOCS = ['README.md', 'README.es.md', 'README.rst', 'README.txt', 'AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'CHANGELOG.md'] as const

/** File names that usually start a program, looked for in the root and its first folder levels. */
const ENTRY_NAMES = new Set([
  'main.ts', 'main.js', 'index.ts', 'index.js', 'main.py', 'app.py', '__main__.py', 'manage.py',
  'main.go', 'main.rs', 'lib.rs', 'Program.cs', 'main.c', 'main.cpp', 'index.html', 'main.ino',
])

/** The facts one manifest gives. */
export interface ManifestFacts {
  path: string
  kind: string
  name?: string
  scripts?: string[]
  members?: string[]
  entries?: string[]
}

/** The finished map before formatting. */
export interface ScoutMap {
  languages: { language: string; files: number }[]
  rootManifests: ManifestFacts[]
  markers: string[]
  packages: ManifestFacts[]
  morePackages: number
  entries: string[]
  docs: string[]
  ci: string[]
  tree: string[]
}

const MAX_SCRIPTS = 12

function extensionOf(name: string): string | undefined {
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? undefined : name.slice(dot + 1).toLowerCase()
}

/**
 * Read the facts from a `package.json`.
 * @param path - the manifest's path relative to the map's root.
 * @param text - the manifest's text.
 * @returns its name, scripts, entry points and workspaces; only the path when it does not parse.
 */
export function packageJsonFacts(path: string, text: string): ManifestFacts {
  const facts: ManifestFacts = { path, kind: 'package.json' }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    // A package.json that does not parse is still named; its facts are left out.
    return facts
  }
  if (typeof data !== 'object' || data === null) return facts
  const record = data as Record<string, unknown>
  if (typeof record.name === 'string') facts.name = record.name
  if (typeof record.scripts === 'object' && record.scripts !== null) facts.scripts = Object.keys(record.scripts).slice(0, MAX_SCRIPTS)
  const workspaces = Array.isArray(record.workspaces)
    ? record.workspaces
    : typeof record.workspaces === 'object' && record.workspaces !== null ? (record.workspaces as { packages?: unknown }).packages : undefined
  if (Array.isArray(workspaces)) facts.members = workspaces.filter((item): item is string => typeof item === 'string')
  const entries: string[] = []
  if (typeof record.main === 'string') entries.push(record.main)
  if (typeof record.bin === 'string') entries.push(record.bin)
  else if (typeof record.bin === 'object' && record.bin !== null) {
    for (const value of Object.values(record.bin)) if (typeof value === 'string') entries.push(value)
  }
  if (entries.length > 0) facts.entries = entries
  return facts
}

/** The keys of one `[section]` in a TOML file, read line by line. */
function tomlSection(text: string, section: string): Map<string, string> {
  const keys = new Map<string, string>()
  let inside = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('[')) {
      inside = line === `[${section}]`
      continue
    }
    if (!inside) continue
    const match = /^([\w.-]+|"[^"]+")\s*=\s*(.*)$/.exec(line)
    if (match !== null) keys.set((match[1] as string).replace(/"/g, ''), (match[2] as string).trim())
  }
  return keys
}

function tomlString(value: string | undefined): string | undefined {
  const match = value === undefined ? null : /^["']([^"']*)["']/.exec(value)
  return match === null ? undefined : match[1]
}

function tomlList(value: string | undefined): string[] | undefined {
  if (value === undefined || !value.startsWith('[')) return undefined
  return [...value.matchAll(/["']([^"']+)["']/g)].map(match => match[1] as string)
}

/**
 * Read the facts from a `pyproject.toml`.
 * @param path - the manifest's path relative to the map's root.
 * @param text - the manifest's text.
 * @returns its name and scripts.
 */
export function pyprojectFacts(path: string, text: string): ManifestFacts {
  const facts: ManifestFacts = { path, kind: 'pyproject.toml' }
  const name = tomlString(tomlSection(text, 'project').get('name')) ?? tomlString(tomlSection(text, 'tool.poetry').get('name'))
  if (name !== undefined) facts.name = name
  const scripts = [...tomlSection(text, 'project.scripts').keys(), ...tomlSection(text, 'tool.poetry.scripts').keys()]
  if (scripts.length > 0) facts.scripts = scripts.slice(0, MAX_SCRIPTS)
  return facts
}

/**
 * Read the facts from a `Cargo.toml`.
 * @param path - the manifest's path relative to the map's root.
 * @param text - the manifest's text.
 * @returns its name and workspace members.
 */
export function cargoFacts(path: string, text: string): ManifestFacts {
  const facts: ManifestFacts = { path, kind: 'Cargo.toml' }
  const name = tomlString(tomlSection(text, 'package').get('name'))
  if (name !== undefined) facts.name = name
  const members = tomlList(tomlSection(text, 'workspace').get('members'))
  if (members !== undefined) facts.members = members
  return facts
}

/**
 * Read the facts from a `go.mod`.
 * @param path - the manifest's path relative to the map's root.
 * @param text - the manifest's text.
 * @returns its module path as the name.
 */
export function goModFacts(path: string, text: string): ManifestFacts {
  const facts: ManifestFacts = { path, kind: 'go.mod' }
  const match = /^module\s+(\S+)/m.exec(text)
  if (match !== null) facts.name = match[1] as string
  return facts
}

/**
 * The workspace globs of a `pnpm-workspace.yaml`.
 * @param text - the file's text.
 * @returns the globs listed under `packages`.
 */
export function pnpmWorkspaceMembers(text: string): string[] {
  const members: string[] = []
  let inside = false
  for (const raw of text.split(/\r?\n/)) {
    if (/^packages\s*:/.test(raw)) {
      inside = true
      continue
    }
    if (!inside) continue
    const item = /^\s+-\s*["']?([^"'#]+?)["']?\s*(#.*)?$/.exec(raw)
    if (item !== null) members.push(item[1] as string)
    else if (/^\S/.test(raw)) inside = false
  }
  return members
}

/**
 * The targets a `Makefile` defines, without special and pattern targets.
 * @param text - the file's text.
 * @returns the target names in file order, each once, up to the script cap.
 */
export function makeTargets(text: string): string[] {
  const targets: string[] = []
  for (const match of text.matchAll(/^([A-Za-z0-9][\w.-]*)\s*:(?!=)/gm)) {
    const target = match[1] as string
    if (!targets.includes(target)) targets.push(target)
  }
  return targets.slice(0, MAX_SCRIPTS)
}

/**
 * The `[env:name]` sections of a `platformio.ini`.
 * @param text - the file's text.
 * @returns the environment names.
 */
export function platformioEnvs(text: string): string[] {
  return [...text.matchAll(/^\[env:([^\]]+)\]/gm)].map(match => match[1] as string)
}

/** The facts of one manifest; a manifest that cannot be read (or is too large) is named without facts. */
async function manifestFacts(read: FileReader, path: string, kind: string): Promise<ManifestFacts> {
  const text = await read(path)
  if (text === undefined) return { path, kind }
  if (kind === 'package.json') return packageJsonFacts(path, text)
  if (kind === 'pyproject.toml') return pyprojectFacts(path, text)
  if (kind === 'Cargo.toml') return cargoFacts(path, text)
  return goModFacts(path, text)
}

function countLanguages(walk: Walk): { language: string; files: number }[] {
  const counts = new Map<string, number>()
  for (const folder of walk.folders.values()) {
    for (const file of folder.files) {
      const ext = extensionOf(file)
      const language = ext === undefined ? undefined : LANGUAGES[ext]
      if (language !== undefined) counts.set(language, (counts.get(language) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([language, files]) => ({ language, files }))
    .sort((a, b) => b.files - a.files || a.language.localeCompare(b.language))
    .slice(0, 8)
}

function treeLines(walk: Walk, folder: WalkedFolder, limits: MapLimits, indent: string, lines: string[]): void {
  if (folder.depth >= limits.treeDepth) return
  const children = folder.folders
    .map(name => walk.folders.get(joinPath(folder.path, name)))
    .filter((child): child is WalkedFolder => child !== undefined)
  for (const child of children.slice(0, limits.maxChildren)) {
    const name = child.path.slice(child.path.lastIndexOf('/') + 1)
    lines.push(`${indent}${name}/ (${String(child.totalFiles)} files)`)
    treeLines(walk, child, limits, `${indent}  `, lines)
  }
  if (children.length > limits.maxChildren) lines.push(`${indent}… ${String(children.length - limits.maxChildren)} more folders`)
}

/**
 * Build the map from a finished walk, reading only manifest files.
 * @param walk - the walk.
 * @param read - reads one file by relative path.
 * @param limits - list limits.
 * @returns the map.
 */
export async function buildMap(walk: Walk, read: FileReader, limits: MapLimits): Promise<ScoutMap> {
  const root = walk.folders.get('') as WalkedFolder
  const rootFiles = new Set(root.files)
  const rootManifests: ManifestFacts[] = []
  for (const kind of PACKAGE_MANIFESTS) {
    if (!rootFiles.has(kind)) continue
    rootManifests.push(await manifestFacts(read, kind, kind))
  }
  const markers: string[] = []
  for (const marker of ROOT_MARKERS) {
    if (!rootFiles.has(marker)) continue
    if (marker === 'pnpm-workspace.yaml') {
      const text = await read(marker)
      const members = text === undefined ? [] : pnpmWorkspaceMembers(text)
      markers.push(members.length > 0 ? `${marker} (${members.join(', ')})` : marker)
    } else if (marker === 'Makefile') {
      const text = await read(marker)
      const targets = text === undefined ? [] : makeTargets(text)
      markers.push(targets.length > 0 ? `Makefile (targets: ${targets.join(', ')})` : marker)
    } else if (marker === 'platformio.ini') {
      const text = await read(marker)
      const envs = text === undefined ? [] : platformioEnvs(text)
      markers.push(envs.length > 0 ? `platformio.ini (envs: ${envs.join(', ')})` : marker)
    } else markers.push(marker)
  }
  for (const file of root.files) {
    if (/\.(sln|csproj|fsproj|vcxproj|xpr|qpf|cst|uvprojx)$/i.test(file) && !markers.includes(file)) markers.push(file)
  }

  const packageFolders: { path: string; kind: string }[] = []
  for (const folder of walk.folders.values()) {
    if (folder.path === '') continue
    const kind = PACKAGE_MANIFESTS.find(name => folder.files.includes(name))
    if (kind !== undefined) packageFolders.push({ path: folder.path, kind })
  }
  const packages: ManifestFacts[] = []
  for (const folder of packageFolders.slice(0, limits.maxPackages)) {
    const facts = await manifestFacts(read, joinPath(folder.path, folder.kind), folder.kind)
    packages.push({ ...facts, path: folder.path })
  }

  const entries: string[] = []
  for (const facts of rootManifests) for (const entry of facts.entries ?? []) entries.push(entry)
  for (const folder of walk.folders.values()) {
    if (folder.depth > 2) continue
    for (const file of folder.files) {
      if (ENTRY_NAMES.has(file)) entries.push(joinPath(folder.path, file))
    }
  }

  const docs = ROOT_DOCS.filter(name => rootFiles.has(name)) as string[]
  const docsFolder = walk.folders.get('docs')
  if (docsFolder !== undefined) docs.push(`docs/ (${String(docsFolder.totalFiles)} files)`)
  const ci = (walk.folders.get('.github/workflows')?.files ?? []).map(file => `.github/workflows/${file}`)
  for (const marker of ['.gitlab-ci.yml', 'azure-pipelines.yml', 'Jenkinsfile']) if (rootFiles.has(marker)) ci.push(marker)

  const tree: string[] = []
  treeLines(walk, root, limits, '', tree)

  return {
    languages: countLanguages(walk),
    rootManifests,
    markers,
    packages,
    morePackages: Math.max(0, packageFolders.length - limits.maxPackages),
    entries: [...new Set(entries)].slice(0, 20),
    docs,
    ci,
    tree,
  }
}

function factsLine(facts: ManifestFacts): string {
  const parts: string[] = []
  if (facts.name !== undefined) parts.push(facts.name)
  if (facts.members !== undefined && facts.members.length > 0) parts.push(`members: ${facts.members.join(', ')}`)
  if (facts.scripts !== undefined && facts.scripts.length > 0) parts.push(`scripts: ${facts.scripts.join(', ')}`)
  return parts.join('; ')
}

/**
 * Format the map as the text the model reads.
 * @param map - the map.
 * @param walk - the walk it came from, for the header counts.
 * @param label - the mapped folder as shown to the model.
 * @returns the map as text.
 */
export function formatMap(map: ScoutMap, walk: Walk, label: string): string {
  const lines: string[] = []
  const folders = walk.folders.size
  lines.push(`Map of ${label}: ${String(walk.fileCount)} files in ${String(folders)} folders${walk.stopped ? ' (stopped at the entry limit; map a subfolder with path for more)' : ''}.`)
  if (walk.skipped.length > 0) lines.push(`Not walked: ${walk.skipped.join(', ')}.`)
  if (map.languages.length > 0) lines.push(`Languages: ${map.languages.map(item => `${item.language} ${String(item.files)}`).join(', ')}.`)
  if (map.rootManifests.length > 0 || map.markers.length > 0) {
    lines.push('', 'Build and manifests:')
    for (const facts of map.rootManifests) {
      const line = factsLine(facts)
      lines.push(`- ${facts.kind}${line.length > 0 ? `: ${line}` : ''}`)
    }
    for (const marker of map.markers) lines.push(`- ${marker}`)
  }
  if (map.packages.length > 0) {
    lines.push('', `Packages (${String(map.packages.length + map.morePackages)}):`)
    for (const facts of map.packages) {
      const line = factsLine(facts)
      lines.push(`- ${facts.path}${line.length > 0 ? `: ${line}` : ''}`)
    }
    if (map.morePackages > 0) lines.push(`- … ${String(map.morePackages)} more`)
  }
  if (map.entries.length > 0) lines.push('', `Entry points: ${map.entries.join(', ')}.`)
  if (map.docs.length > 0) lines.push(`Docs: ${map.docs.join(', ')}.`)
  if (map.ci.length > 0) lines.push(`CI: ${map.ci.join(', ')}.`)
  if (map.tree.length > 0) lines.push('', 'Folders:', ...map.tree)
  return lines.join('\n')
}
