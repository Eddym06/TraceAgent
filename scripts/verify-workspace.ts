/**
 * Workspace consistency gate for renamed or newly created packages.
 *
 * Run: `tsx scripts/verify-workspace.ts` (add `--generated` after a build to also scan emitted `.d.ts` files).
 *
 * Every check reports the offending file and the rule it breaks, and the process exits 1 on any finding:
 * - `workspace-deps`: each `workspace:` dependency names a package that exists in the workspace.
 * - `stale-imports`: a `@deepseek-ai/*` import specifier is declared by the importing package or is the package itself.
 * - `exports-paths`: each imported workspace subpath is served by the package `exports` or a `tsconfig.base.json#paths` alias.
 * - `tsconfig-coverage`: each buildable package is reachable through project references from the aggregate
 *   tsconfigs, or is at least type-checked by an `include`/`files` entry of one of them. A package whose
 *   `tsdown.config.ts` bundles `lib/types/*` must be a project reference, because only `tsc -b` emits that output.
 * - `generated-dts`: generated `lib/*.d.ts` files import only resolvable specifiers.
 *
 * @module scripts/verify-workspace
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = resolve(import.meta.dirname, '..')
const WORKSPACE_GLOBS = [
  { dir: 'vendor', depth: 1 },
  { dir: 'packages', depth: 2 },
  { dir: 'apps', depth: 1 },
  { dir: 'native', depth: 1 },
  { dir: 'native/system/packages', depth: 1 },
] as const
const AGGREGATE_TSCONFIGS = ['tsconfig.host.json', 'tsconfig.client.json'] as const
const SOURCE_EXTENSION = /\.(?:ts|tsx|mts|cts|mjs)$/
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const
/** Scope that the rebrand replaced; a specifier in it must be declared by its importer. */
const LEGACY_SCOPE = '@deepseek-ai/'
/** Names in {@link LEGACY_SCOPE} that are still the published name of a package. */
const RETAINED_LEGACY_NAMES = new Set(['@deepseek-ai/dsh'])
const NODE_BUILTINS = new Set(builtinModules.flatMap(name => [name, `node:${name}`]))

/** One workspace member. */
export interface WorkspacePackage {
  /** Absolute directory. */
  readonly dir: string
  /** Repository-relative directory using `/`. */
  readonly rel: string
  /** Parsed `package.json`. */
  readonly manifest: PackageManifest
}

/** The `package.json` fields this gate reads. */
export interface PackageManifest {
  readonly name?: string
  readonly main?: string
  readonly exports?: unknown
  readonly dependencies?: Readonly<Record<string, string>>
  readonly devDependencies?: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
  readonly optionalDependencies?: Readonly<Record<string, string>>
}

/** One violated rule. */
export interface Finding {
  /** Check identifier. */
  readonly check: string
  /** Repository-relative file. */
  readonly file: string
  /** Human-readable explanation. */
  readonly message: string
}

/**
 * Parse a JSON file that may contain `//` line comments and trailing commas (tsconfig style).
 * @param file - absolute path.
 * @returns The parsed value.
 */
export function readJsonc(file: string): unknown {
  const text = readFileSync(file, 'utf8')
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i)
    if (inString) {
      out += ch
      if (ch === '\\') out += text[++i] ?? ''
      else if (ch === '"') inString = false
    } else if (ch === '"') {
      inString = true
      out += ch
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (ch === '/' && text[i + 1] === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++
      i++
    } else {
      out += ch
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

/**
 * Enumerate workspace packages.
 * @returns Every directory under the workspace globs that has a `package.json`.
 */
export function discoverPackages(): WorkspacePackage[] {
  const found: WorkspacePackage[] = []
  const visit = (dir: string, depth: number): void => {
    for (const entry of readdirSync(dir).sort()) {
      const child = join(dir, entry)
      if (entry === 'node_modules' || !statSync(child).isDirectory()) continue
      if (depth === 1) {
        const manifestPath = join(child, 'package.json')
        if (existsSync(manifestPath)) {
          found.push({
            dir: child,
            rel: relative(ROOT, child).split('\\').join('/'),
            manifest: JSON.parse(readFileSync(manifestPath, 'utf8')) as PackageManifest,
          })
        }
      } else {
        visit(child, depth - 1)
      }
    }
  }
  for (const glob of WORKSPACE_GLOBS) visit(join(ROOT, glob.dir), glob.depth)
  return found
}

/**
 * Collect every dependency entry of a manifest.
 * @param manifest - a parsed `package.json`.
 * @returns `[dependencyKey, specifier]` pairs across all dependency fields.
 */
function dependencyEntries(manifest: PackageManifest): Array<[string, string]> {
  return DEPENDENCY_FIELDS.flatMap(field => Object.entries(manifest[field] ?? {}))
}

/**
 * Resolve the package a `workspace:` specifier points at.
 * @param key - the dependency key (used by `workspace:^` and `workspace:*`).
 * @param specifier - the value after `workspace:`.
 * @returns The target package name, or undefined for a path specifier.
 */
export function workspaceTarget(key: string, specifier: string): string | undefined {
  const body = specifier.slice('workspace:'.length)
  if (body.startsWith('.') || body.startsWith('/')) return undefined
  const alias = /^(@[^/@]+\/[^@]+|[^@/][^@]*)@/.exec(body)
  return alias === null ? key : alias[1]
}

/**
 * Check that every `workspace:` dependency resolves to a workspace package.
 * @param packages - discovered workspace members.
 * @returns Findings, one per unresolved dependency.
 */
export function checkWorkspaceDeps(packages: readonly WorkspacePackage[]): Finding[] {
  const names = new Set(packages.map(pkg => pkg.manifest.name))
  const findings: Finding[] = []
  for (const pkg of packages) {
    for (const [key, specifier] of dependencyEntries(pkg.manifest)) {
      if (!specifier.startsWith('workspace:')) continue
      const target = workspaceTarget(key, specifier)
      if (target !== undefined && !names.has(target)) {
        findings.push({
          check: 'workspace-deps',
          file: `${pkg.rel}/package.json`,
          message: `${key} -> ${specifier} names ${target}, which is not a workspace package`,
        })
      }
    }
  }
  return findings
}

/**
 * List import specifiers of a source text.
 * @param text - file contents.
 * @returns Every static import/export-from, dynamic `import()`, and `require()` specifier.
 */
export function importSpecifiers(text: string): string[] {
  const specifiers: string[] = []
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\1/g
  for (const match of text.matchAll(pattern)) specifiers.push((match[2] ?? '').replace(/\?.*$/, ''))
  return specifiers
}

/**
 * Split a bare specifier into its package name.
 * @param specifier - module specifier such as `@scope/name/sub`.
 * @returns `@scope/name` or `name`; undefined for relative, absolute, or builtin specifiers.
 */
export function packageOfSpecifier(specifier: string): string | undefined {
  if (specifier.startsWith('.') || specifier.startsWith('/') || NODE_BUILTINS.has(specifier)) return undefined
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

/**
 * Yield source files under a directory, skipping build output and dependencies.
 * @param dir - absolute directory.
 * @returns Absolute file paths.
 */
function* sourceFiles(dir: string): Generator<string> {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'lib' || entry === 'fixtures' || entry === '__snapshots__') continue
    const child = join(dir, entry)
    if (statSync(child).isDirectory()) yield* sourceFiles(child)
    else if (SOURCE_EXTENSION.test(entry)) yield child
  }
}

/**
 * Collect every bare import specifier used by workspace sources and root scripts.
 * @param packages - discovered workspace members.
 * @returns Distinct specifiers, subpaths included.
 */
export function importedSpecifiers(packages: readonly WorkspacePackage[]): Set<string> {
  const used = new Set<string>()
  const dirs = [...packages.filter(pkg => !pkg.rel.startsWith('native/')).map(pkg => pkg.dir), join(ROOT, 'scripts')]
  for (const dir of dirs) {
    for (const file of sourceFiles(dir)) {
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        if (packageOfSpecifier(specifier) !== undefined) used.add(specifier)
      }
    }
  }
  return used
}

/**
 * Check that no source imports a legacy-scope package it does not declare.
 * @param packages - discovered workspace members.
 * @returns Findings, one per file and specifier.
 */
export function checkStaleImports(packages: readonly WorkspacePackage[]): Finding[] {
  const findings: Finding[] = []
  const scan = (label: string, dir: string, declared: ReadonlySet<string>): void => {
    for (const file of sourceFiles(dir)) {
      const seen = new Set<string>()
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        const name = packageOfSpecifier(specifier)
        if (name === undefined || !name.startsWith(LEGACY_SCOPE) || declared.has(name) || seen.has(name)) continue
        seen.add(name)
        findings.push({
          check: 'stale-imports',
          file: relative(ROOT, file).split('\\').join('/'),
          message: `imports ${specifier}, but ${label} does not declare ${name}`,
        })
      }
    }
  }
  for (const pkg of packages) {
    // native/ tests install the packed tarballs under their published names.
    if (pkg.rel.startsWith('native/')) continue
    const declared = new Set([...dependencyEntries(pkg.manifest).map(([key]) => key), pkg.manifest.name ?? ''])
    for (const name of RETAINED_LEGACY_NAMES) if (packages.some(other => other.manifest.name === name)) declared.add(name)
    scan(pkg.rel, pkg.dir, declared)
  }
  const rootManifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as PackageManifest
  const rootDeclared = new Set([...dependencyEntries(rootManifest).map(([key]) => key), ...RETAINED_LEGACY_NAMES])
  scan('the root package.json', join(ROOT, 'scripts'), rootDeclared)
  return findings
}

/**
 * Map each package's manifest name to the alias its consumers import it by.
 * @param packages - discovered workspace members.
 * @returns Real name to alias; a package nobody aliases keeps its own name.
 */
export function consumerAliases(packages: readonly WorkspacePackage[]): Map<string, string> {
  const aliases = new Map<string, string>()
  for (const pkg of packages) {
    for (const [key, specifier] of dependencyEntries(pkg.manifest)) {
      if (!specifier.startsWith('workspace:')) continue
      const target = workspaceTarget(key, specifier)
      if (target !== undefined && target !== key) aliases.set(target, key)
    }
  }
  return aliases
}

/**
 * Test whether an `exports` map serves a subpath.
 * @param exportsField - the manifest `exports` value.
 * @param subpath - `.` or `./x/y`.
 * @returns True for an exact key or a single-`*` pattern key that matches.
 */
export function exportsServe(exportsField: unknown, subpath: string): boolean {
  if (typeof exportsField !== 'object' || exportsField === null) return false
  return Object.keys(exportsField).some((key) => {
    const star = key.indexOf('*')
    if (star < 0) return key === subpath
    return subpath.startsWith(key.slice(0, star)) && subpath.endsWith(key.slice(star + 1))
  })
}

/**
 * Check that every imported workspace subpath resolves through `tsconfig.base.json#paths` or the package `exports`.
 * @param packages - discovered workspace members.
 * @returns Findings, one per unresolved specifier.
 */
export function checkExportsPaths(packages: readonly WorkspacePackage[]): Finding[] {
  const base = readJsonc(join(ROOT, 'tsconfig.base.json')) as { compilerOptions?: { paths?: Record<string, unknown> } }
  const paths = base.compilerOptions?.paths ?? {}
  const aliases = consumerAliases(packages)
  const byName = new Map<string, WorkspacePackage>()
  for (const pkg of packages) {
    const real = pkg.manifest.name
    if (real === undefined) continue
    byName.set(real, pkg)
    byName.set(aliases.get(real) ?? real, pkg)
  }
  const findings: Finding[] = []
  for (const specifier of importedSpecifiers(packages)) {
    const name = packageOfSpecifier(specifier)
    const pkg = name === undefined ? undefined : byName.get(name)
    if (name === undefined || pkg === undefined || pkg.manifest.exports === undefined) continue
    const subpath = `.${specifier.slice(name.length)}`
    if (paths[specifier] !== undefined || hasPathPattern(paths, specifier) || exportsServe(pkg.manifest.exports, subpath)) continue
    findings.push({
      check: 'exports-paths',
      file: `${pkg.rel}/package.json`,
      message: `${specifier} is imported but exports has no "${subpath}" and tsconfig.base.json paths has no alias`,
    })
  }
  return findings
}

/**
 * Test whether a wildcard `paths` key such as `@scope/pkg-*` matches an alias.
 * @param paths - the `paths` table.
 * @param alias - candidate specifier.
 * @returns True when a single-`*` key matches.
 */
function hasPathPattern(paths: Readonly<Record<string, unknown>>, alias: string): boolean {
  return Object.keys(paths).some((key) => {
    const star = key.indexOf('*')
    return star >= 0 && alias.startsWith(key.slice(0, star)) && alias.endsWith(key.slice(star + 1))
  })
}

/** Directories reachable from a tsconfig, and the source globs it type-checks. */
interface TsconfigReach {
  readonly referenced: Set<string>
  readonly covered: string[]
}

/**
 * Follow `references` transitively from the aggregate tsconfigs.
 * @returns Absolute directories of every referenced project, plus repository-relative `include`/`files` entries.
 */
export function collectTsconfigReach(): TsconfigReach {
  const referenced = new Set<string>()
  const covered: string[] = []
  const visited = new Set<string>()
  const visit = (file: string, aggregate: boolean): void => {
    if (visited.has(file) || !existsSync(file)) return
    visited.add(file)
    const config = readJsonc(file) as { include?: string[]; files?: string[]; references?: Array<{ path: string }> }
    if (aggregate) covered.push(...(config.include ?? []), ...(config.files ?? []))
    referenced.add(dirname(file))
    for (const reference of config.references ?? []) {
      const target = resolve(dirname(file), reference.path)
      visit(target.endsWith('.json') ? target : join(target, 'tsconfig.json'), false)
    }
  }
  for (const name of AGGREGATE_TSCONFIGS) visit(join(ROOT, name), true)
  visit(join(ROOT, 'tsconfig.json'), false)
  return { referenced, covered }
}

/**
 * Check that every package with a build output is compiled by the aggregate tsconfigs.
 * @param packages - discovered workspace members.
 * @param reach - result of {@link collectTsconfigReach}.
 * @returns Findings for packages that no aggregate reaches.
 */
export function checkTsconfigCoverage(packages: readonly WorkspacePackage[], reach: TsconfigReach = collectTsconfigReach()): Finding[] {
  const findings: Finding[] = []
  for (const pkg of packages) {
    if (!pkg.rel.startsWith('packages/') && !pkg.rel.startsWith('vendor/')) continue
    if (!existsSync(join(pkg.dir, 'src'))) continue
    const emitsLib = (pkg.manifest.main ?? '').startsWith('lib/') || JSON.stringify(pkg.manifest.exports ?? {}).includes('./lib/')
    if (reach.referenced.has(pkg.dir)) continue
    const typeChecked = reach.covered.some(entry => entry.replace(/^\.\//, '').startsWith(`${pkg.rel}/`))
    const tsdownConfig = join(pkg.dir, 'tsdown.config.ts')
    const bundlesFromSource = existsSync(tsdownConfig)
    const bundlesTscOutput = bundlesFromSource && readFileSync(tsdownConfig, 'utf8').includes('lib/types/')
    if (bundlesTscOutput) {
      findings.push({
        check: 'tsconfig-coverage',
        file: `${pkg.rel}/tsdown.config.ts`,
        message: `bundles lib/types/ but no aggregate tsconfig references ${pkg.rel}, so \`tsc -b\` never emits that entry and tsdown cannot resolve it`,
      })
    } else if (emitsLib && !bundlesFromSource) {
      findings.push({
        check: 'tsconfig-coverage',
        file: `${pkg.rel}/package.json`,
        message: `exports lib/ without its own tsdown.config.ts, but no aggregate tsconfig references ${pkg.rel}, so \`tsc -b\` never emits lib/types`,
      })
    } else if (!typeChecked) {
      findings.push({ check: 'tsconfig-coverage', file: `${pkg.rel}/package.json`, message: `${pkg.rel} is absent from the aggregate tsconfigs` })
    }
  }
  return findings
}

/**
 * Check generated `lib/*.d.ts` files for imports that cannot resolve.
 * @param packages - discovered workspace members.
 * @returns Findings, one per file and specifier; empty for packages that are not built.
 */
export function checkGeneratedDts(packages: readonly WorkspacePackage[]): Finding[] {
  const aliases = consumerAliases(packages)
  const findings: Finding[] = []
  for (const pkg of packages) {
    const lib = join(pkg.dir, 'lib')
    if (!existsSync(lib)) continue
    const declared = new Set([...dependencyEntries(pkg.manifest).map(([key]) => key), pkg.manifest.name ?? '', aliases.get(pkg.manifest.name ?? '') ?? ''])
    for (const entry of readdirSync(lib)) {
      if (!entry.endsWith('.d.ts')) continue
      const file = join(lib, entry)
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        const name = packageOfSpecifier(specifier)
        const relativeMiss = name === undefined && specifier.startsWith('.') && !resolvesRelative(dirname(file), specifier)
        const undeclared = name !== undefined && !declared.has(name) && !name.startsWith('@types/')
        if (relativeMiss || undeclared) {
          findings.push({
            check: 'generated-dts',
            file: relative(ROOT, file).split('\\').join('/'),
            message: `imports ${specifier}, which ${relativeMiss ? 'does not exist' : `${pkg.rel} does not declare`}`,
          })
        }
      }
    }
  }
  return findings
}

/**
 * Test whether a relative declaration import points at an existing file.
 * @param dir - directory of the importing file.
 * @param specifier - relative specifier.
 * @returns True when a declaration, source, or emitted file exists for it.
 */
function resolvesRelative(dir: string, specifier: string): boolean {
  const target = resolve(dir, specifier)
  const stem = target.replace(/\.(?:js|ts|mjs)$/, '')
  return [target, `${stem}.d.ts`, `${stem}.ts`, `${stem}.js`, join(target, 'index.d.ts')].some(path => existsSync(path) && statSync(path).isFile())
}

/**
 * Run every check.
 * @param options - `generated` also scans emitted declarations.
 * @returns All findings.
 */
export function verifyWorkspace(options: { readonly generated: boolean }): Finding[] {
  const packages = discoverPackages()
  return [
    ...checkWorkspaceDeps(packages),
    ...checkStaleImports(packages),
    ...checkExportsPaths(packages),
    ...checkTsconfigCoverage(packages),
    ...options.generated ? checkGeneratedDts(packages) : [],
  ]
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const findings = verifyWorkspace({ generated: process.argv.includes('--generated') })
  for (const finding of findings) console.error(`[${finding.check}] ${finding.file}: ${finding.message}`)
  if (findings.length > 0) {
    console.error(`verify-workspace: ${findings.length} finding(s). After renaming or creating packages run pnpm install, pnpm run typecheck, then this gate.`)
    process.exit(1)
  }
  console.log('verify-workspace: ok')
}
