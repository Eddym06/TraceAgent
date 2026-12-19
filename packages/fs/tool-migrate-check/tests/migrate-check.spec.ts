import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import * as MigrateCheck from '../src/index.ts'
import {
  compareVersions, findPlaces, importPattern, mentionedNames, parseChangelog, parseVersion, sectionsInRange, validateMigrateCheckArgs,
} from '../src/index.ts'
import type { MigrateCheckArgs, MigrateCheckValue, Version } from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-migrate-check-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return root
}

async function setup(root: string, config: MigrateCheck.Config = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(MigrateCheck, config)
  return ctx
}

let counter = 0
interface Result {
  isError: boolean | undefined
  text: string
  value: MigrateCheckValue
}

async function check(ctx: Context, args: unknown): Promise<Result> {
  const result = await ctx.tools.execute({
    callId: ToolCallId(`migrate-${String(++counter)}`), name: 'migrate_check', arguments: args, signal: new AbortController().signal,
  })
  return {
    isError: result.isError,
    text: result.content.map(block => (block.type === 'text' ? block.text : '')).join(''),
    value: (result as unknown as { value: MigrateCheckValue }).value,
  }
}

const version = (text: string): Version => parseVersion(text) as Version

const CHANGELOG = [
  '# Changelog',
  '',
  '## Unreleased',
  '',
  '- Remove `legacyThing` (not out yet).',
  '',
  '## [4.0.0](https://example.test/4.0.0) - 2025-01-02',
  '',
  '### Breaking Changes',
  '',
  '- `parse` now throws on empty input.',
  '- The `strict` option',
  '  moved to `createParser()`.',
  '',
  '### Features',
  '',
  '- Add `stream()` helper.',
  '',
  '## 3.1.0',
  '',
  '- Deprecate `oldParse()`; use `parse` instead.',
  '- Faster startup.',
  '',
  '## 3.0.0',
  '',
  '- Removed `ancient()`.',
  '',
].join('\n')

function nodeProject(extra: Record<string, string> = {}, changelog = CHANGELOG, pkgVersion: string | null = '4.0.0'): Record<string, string> {
  return {
    'node_modules/demo-lib/package.json': JSON.stringify({ name: 'demo-lib', ...pkgVersion === null ? {} : { version: pkgVersion }, types: 'index.d.ts' }),
    'node_modules/demo-lib/index.d.ts': 'export declare function parse(input: string): number;\n',
    ...changelog === '' ? {} : { 'node_modules/demo-lib/CHANGELOG.md': changelog },
    'src/main.ts': [
      "import { parse, oldParse } from 'demo-lib'",
      '',
      "const value = parse('1')",
      'const old = oldParse(value)',
      '',
    ].join('\n'),
    'src/other.js': "const lib = require('demo-lib/sub')\nlib.createParser({ strict: true })\n",
    'src/unrelated.ts': 'const parse = (text: string) => text\n',
    'src/readme.txt': "import { parse } from 'demo-lib'\n",
    'node_modules/other/index.js': "import { parse } from 'demo-lib'\n",
    '.cache/hidden.ts': "import { parse } from 'demo-lib'\n",
    ...extra,
  }
}

describe('versions', () => {
  it('parses versions with a v, a pre-release tag, or a missing patch', () => {
    expect(parseVersion('v4.1.0')).toEqual({ text: '4.1.0', parts: [4, 1, 0], pre: '' })
    expect(parseVersion('2.0')).toEqual({ text: '2.0', parts: [2, 0, 0], pre: '' })
    expect(parseVersion('1.0.0-beta.2 (2024)')).toEqual({ text: '1.0.0-beta.2', parts: [1, 0, 0], pre: 'beta.2' })
    expect(parseVersion('latest')).toBeUndefined()
  })

  it('orders versions the way semver does', () => {
    const sorted = ['1.0.0', '1.0.0-rc.1', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '0.9.9', '1.0.0-alpha', '1.0.0-alpha.1', '2.0.0', '1.1.0']
      .map(version).sort(compareVersions).map(item => item.text)
    expect(sorted).toEqual(['0.9.9', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.1.0', '2.0.0'])
    expect(compareVersions(version('1.0.0-beta'), version('1.0.0-beta'))).toBe(0)
    expect(compareVersions(version('1.0.0-rc.01'), version('1.0.0-rc.1'))).toBe(0)
    expect(compareVersions(version('1.0.0-a.b'), version('1.0.0-a.b.c'))).toBeLessThan(0)
    expect(compareVersions(version('1.0.0-a.b.c'), version('1.0.0-a.b'))).toBeGreaterThan(0)
    expect(compareVersions(version('1.0.0-b'), version('1.0.0-a'))).toBeGreaterThan(0)
    expect(compareVersions(version('1.0.0'), version('1.0.0-rc'))).toBeGreaterThan(0)
  })
})

describe('changelogs', () => {
  it('splits a Markdown changelog into versions, skipping Unreleased, and marks breaking notes', () => {
    const sections = parseChangelog(CHANGELOG, 'demo-lib')
    expect(sections.map(section => section.version.text)).toEqual(['4.0.0', '3.1.0', '3.0.0'])
    expect(sections[0]?.notes).toEqual([
      { version: '4.0.0', text: '`parse` now throws on empty input.', breaking: true },
      { version: '4.0.0', text: 'The `strict` option moved to `createParser()`.', breaking: true },
      { version: '4.0.0', text: 'Add `stream()` helper.', breaking: false },
    ])
    expect(sections[1]?.notes.map(note => note.breaking)).toEqual([true, false])
  })

  it('reads underlined headings, release-style headings, and plain version lines', () => {
    const text = [
      'Release History',
      '===============',
      '',
      'Some text before any version.',
      '',
      'demo-lib 2.0.0 (2024-03-01)',
      '---------------------------',
      '',
      '**Breaking**',
      '',
      '* Dropped Python 3.7.',
      '',
      'Version 1.5.0',
      '~~~~~~~~~~~~~',
      '',
      '1) Fixed a bug',
      '   in the parser.',
      '',
      'demo-lib@1.4.0',
      '- Something.',
      '',
      '  1.3.0 indented, so it is a note',
      'Release 1.2.0',
      '- Next.',
      '- 1.1.0 is a bullet, so it is a note',
      `1.0.0 ${'long text '.repeat(10)}`,
      '',
      '---',
      '',
      '## Upcoming',
      '- Not released.',
      '### v0.9.0',
      '- Old.',
      '#### Changed',
      '- Replaced the reader.',
      '\r',
    ].join('\r\n')
    const sections = parseChangelog(text, 'demo-lib')
    expect(sections.map(section => section.version.text)).toEqual(['2.0.0', '1.5.0', '1.4.0', '1.2.0', '0.9.0'])
    expect(sections[0]?.notes).toEqual([
      { version: '2.0.0', text: '**Breaking**', breaking: true },
      { version: '2.0.0', text: 'Dropped Python 3.7.', breaking: true },
    ])
    expect(sections[1]?.notes.map(note => note.text)).toEqual(['Fixed a bug in the parser.'])
    expect(sections[2]?.notes.map(note => note.text)).toEqual(['Something.', '1.3.0 indented, so it is a note'])
    expect(sections[3]?.notes.map(note => note.text)).toEqual(['Next.', `1.1.0 is a bullet, so it is a note 1.0.0 ${'long text '.repeat(10).trim()}`])
    expect(sections[4]?.notes).toEqual([
      { version: '0.9.0', text: 'Old.', breaking: false },
      { version: '0.9.0', text: 'Replaced the reader.', breaking: true },
    ])
  })

  it('uses a top-level heading without a version as the topic of the notes under it', () => {
    const sections = parseChangelog('## 2.0.0\n- \n## Removed\n- The old API.\n', 'demo')
    expect(sections[0]?.notes).toEqual([{ version: '2.0.0', text: 'The old API.', breaking: true }])
  })

  it('names the identifiers a note mentions, leaving out words and the package name', () => {
    expect(mentionedNames('`parse(input, options)` now throws; `demo-lib` and `Demo` are the package; use `x` or `2fast`', 'demo-lib'))
      .toEqual(['parse', 'input'])
    expect(mentionedNames('Renamed oldParse() to newParse(), and obj.method() stays; `parse` `parse`', 'demo')).toEqual(['parse', 'oldParse', 'newParse'])
    expect(mentionedNames('Nothing named here.', 'demo')).toEqual([])
  })
})

describe('code search', () => {
  it('matches Node imports, requires, and dynamic imports, with subpaths', () => {
    const node = importPattern('node', '@scope/demo.lib')
    expect(node.test("import { a } from '@scope/demo.lib'")).toBe(true)
    expect(node.test('import "@scope/demo.lib/sub"')).toBe(true)
    expect(node.test("const a = require( '@scope/demo.lib')")).toBe(true)
    expect(node.test("await import('@scope/demo.lib')")).toBe(true)
    expect(node.test("import { a } from '@scope/demoXlib'")).toBe(false)
    expect(node.test("import { a } from '@scope/demo.lib-extra'")).toBe(false)
  })

  it('matches Python imports of a module and its submodules', () => {
    const python = importPattern('python', 'requests')
    expect(python.test('import requests')).toBe(true)
    expect(python.test('import os, requests')).toBe(true)
    expect(python.test('from requests.adapters import HTTPAdapter')).toBe(true)
    expect(python.test('    from requests import get')).toBe(true)
    expect(python.test('import requests_mock')).toBe(false)
    expect(python.test('# see requests docs')).toBe(false)
  })

  it('lists the lines that use a name as a whole identifier, cut to length', () => {
    const text = `parse(a)\r\nconst reparse = 1\r\n$parse()\r\nparse(b); oldParse(c); parse(d) ${'x'.repeat(40)}\r\n`
    expect(findPlaces('a.ts', text, ['parse', 'oldParse'], 30)).toEqual([
      { path: 'a.ts', line: 1, code: 'parse(a)', names: ['parse'] },
      { path: 'a.ts', line: 4, code: 'parse(b); oldParse(c); parse(…', names: ['parse', 'oldParse'] },
    ])
    expect(findPlaces('a.ts', text, [], 30)).toEqual([])
  })

  it('keeps the sections in range newest first, merging repeated versions', () => {
    const sections = parseChangelog('## 1.0.0\n- a\n## 3.0.0\n- b\n## 2.0.0\n- c\n## 3.0.0\n- d\n## 4.0.0\n- e\n', 'demo')
    expect(sectionsInRange(sections, version('1.0.0'), version('3.0.0')).map(section => [section.version.text, section.notes.map(note => note.text)]))
      .toEqual([['3.0.0', ['b', 'd']], ['2.0.0', ['c']]])
  })
})

describe('arguments', () => {
  it('rejects arguments it cannot use', () => {
    const base: MigrateCheckArgs = { package: 'demo', from: '1.0.0' }
    expect(() => { validateMigrateCheckArgs(base) }).not.toThrow()
    expect(() => { validateMigrateCheckArgs({ ...base, package: ' ' }) }).toThrow(/package must name/)
    expect(() => { validateMigrateCheckArgs({ ...base, from: 'old' }) }).toThrow(/from must be/)
    expect(() => { validateMigrateCheckArgs({ ...base, to: 'new' }) }).toThrow(/to must be/)
    for (const path of ['/abs', 'C:/abs', '../out', 'a/../../out']) {
      expect(() => { validateMigrateCheckArgs({ ...base, path }) }).toThrow(/path must be/)
    }
    expect(() => { validateMigrateCheckArgs({ ...base, path: 'packages\\app' }) }).not.toThrow()
    expect(() => { validateMigrateCheckArgs({ ...base, language: 'ruby' as never }) }).toThrow(/language must be/)
    expect(() => { validateMigrateCheckArgs({ ...base, all: 'yes' as never }) }).toThrow(/all must be/)
  })
})

describe('migrate_check', () => {
  it('registers the tool and its prompt section, with a call card', async () => {
    const ctx = await setup(await project({}))
    const tool = ctx.tools.get('migrate_check')
    expect(tool?.presentCall?.({ package: 'demo', from: '1.0.0' })).toEqual({ card: 'generic', title: 'migrate_check: demo 1.0.0 → installed', kind: 'read' })
    expect(tool?.presentCall?.({ package: 'demo', from: '1.0.0', to: '2.0.0' })).toMatchObject({ title: 'migrate_check: demo 1.0.0 → 2.0.0' })
    expect(tool?.presentCall?.({ package: 'demo' })).toBeUndefined()
    expect(MigrateCheck.SECTION).toContain('migrate_check')
  })

  it('lists the breaking notes since the old version and the code that uses the names they mention', async () => {
    const ctx = await setup(await project(nodeProject()))
    const result = await check(ctx, { package: 'demo-lib', from: '3.0.0' })
    expect(result.isError).toBeFalsy()
    expect(result.value).toMatchObject({ status: 'ok', package: 'demo-lib', language: 'node', from: '3.0.0', to: '4.0.0', installed: '4.0.0' })
    expect(result.value.places).toBe(4)
    expect(result.text).toBe([
      'migrate_check: demo-lib 3.0.0 → 4.0.0 (the installed version); notes from node_modules/demo-lib/CHANGELOG.md.',
      '2 versions in range (4.0.0, 3.1.0): 5 notes, 3 of them about something that breaks, is removed, renamed, or deprecated.',
      '',
      'Code that uses a name those notes mention: 4 places in 2 of the 2 files that import demo-lib.',
      "- src/main.ts:1 (`parse`, `oldParse`): import { parse, oldParse } from 'demo-lib'",
      "- src/main.ts:3 (`parse`): const value = parse('1')",
      '- src/main.ts:4 (`oldParse`): const old = oldParse(value)',
      '- src/other.js:2 (`createParser`, `strict`): lib.createParser({ strict: true })',
      '',
      'Notes about something that breaks or goes away, newest first:',
      '- 4.0.0: `parse` now throws on empty input.',
      '- 4.0.0: The `strict` option moved to `createParser()`.',
      '- 3.1.0: Deprecate `oldParse()`; use `parse` instead.',
      '',
      '2 other notes in range are not shown; pass all: true to list them.',
    ].join('\n'))
  })

  it('cuts long lists, lists the other notes on request, and stops at the file limit', async () => {
    const ctx = await setup(await project(nodeProject()), { maxPlaces: 2, maxNotes: 2, maxNoteChars: 20, maxFiles: 2 })
    const result = await check(ctx, { package: 'demo-lib', from: '2.0.0', to: '4.0.0', all: true })
    expect(result.text).toBe([
      'migrate_check: demo-lib 2.0.0 → 4.0.0; notes from node_modules/demo-lib/CHANGELOG.md.',
      '3 versions in range (4.0.0, 3.1.0, 3.0.0): 6 notes, 4 of them about something that breaks, is removed, renamed, or deprecated.',
      '',
      'Code that uses a name those notes mention: 4 places in 2 of the 2 files that import demo-lib.',
      "- src/main.ts:1 (`parse`, `oldParse`): import { parse, oldParse } from 'demo-lib'",
      "- src/main.ts:3 (`parse`): const value = parse('1')",
      '- … and 2 more places',
      'Stopped after 2 code files; some uses may be missing. Pass path to search one folder.',
      '',
      'Notes about something that breaks or goes away, newest first:',
      '- 4.0.0: `parse` now throws…',
      '- 4.0.0: The `strict` option…',
      '- … and 2 more notes',
      '',
      'Other notes, newest first:',
      '- 4.0.0: Add `stream()` help…',
      '- 3.1.0: Faster startup.',
    ].join('\n'))
  })

  it('says when no file imports the dependency, or none uses a name the notes mention', async () => {
    const none = await setup(await project(nodeProject({ 'src/main.ts': '', 'src/other.js': '' })))
    expect((await check(none, { package: 'demo-lib', from: '3.0.0' })).text)
      .toContain('\nNo JavaScript or TypeScript file here imports demo-lib, so no code was matched against the 4 names those notes mention.\n')
    const unused = await setup(await project(nodeProject({ 'src/main.ts': "import 'demo-lib'\n", 'src/other.js': '' })))
    expect((await check(unused, { package: 'demo-lib', from: '3.0.0' })).text)
      .toContain('\nNone of the 1 file that imports demo-lib uses a name those notes mention (parse, strict, createParser, oldParse).\n')
  })

  it('skips the code search when the breaking notes name nothing, and words the counts for one note', async () => {
    const changelog = '## 2.0.0\n- Dropped Node 16.\n- Faster.\n## 1.0.0\n- First.\n'
    const ctx = await setup(await project(nodeProject({}, changelog, '2.0.0')))
    expect((await check(ctx, { package: 'demo-lib', from: '1.0.0' })).text).toBe([
      'migrate_check: demo-lib 1.0.0 → 2.0.0 (the installed version); notes from node_modules/demo-lib/CHANGELOG.md.',
      '1 version in range (2.0.0): 2 notes, 1 of them about something that breaks, is removed, renamed, or deprecated.',
      '',
      'Notes about something that breaks or goes away, newest first:',
      '- 2.0.0: Dropped Node 16.',
      '',
      '1 other note in range is not shown; pass all: true to list them.',
    ].join('\n'))
    const quiet = await setup(await project(nodeProject({}, '## 2.0.0\n- Faster.\n## 1.5.0\n- Removed `parse`.\n', '2.0.0')))
    expect((await check(quiet, { package: 'demo-lib', from: '1.5.0' })).text).toBe([
      'migrate_check: demo-lib 1.5.0 → 2.0.0 (the installed version); notes from node_modules/demo-lib/CHANGELOG.md.',
      '1 version in range (2.0.0): 1 note, 0 of them about something that breaks, is removed, renamed, or deprecated.',
      '',
      '1 other note in range is not shown; pass all: true to list them.',
    ].join('\n'))
  })

  it('names at most twelve versions in the summary line', async () => {
    const changelog = Array.from({ length: 14 }, (_, index) => `## 1.${String(14 - index)}.0\n- Removed \`thing${String(index)}\`.\n`).join('')
    const ctx = await setup(await project(nodeProject({}, changelog, '1.14.0')))
    const result = await check(ctx, { package: 'demo-lib', from: '1.0.0' })
    expect(result.text).toContain('14 versions in range (1.14.0, 1.13.0, 1.12.0, 1.11.0, 1.10.0, 1.9.0, 1.8.0, 1.7.0, 1.6.0, 1.5.0, 1.4.0, 1.3.0, and 2 more): 14 notes')
    expect(result.text).not.toContain('other note')
  })

  it('warns when the asked version is newer than the installed copy', async () => {
    const ctx = await setup(await project(nodeProject()))
    const result = await check(ctx, { package: 'demo-lib', from: '3.0.0', to: '5.0.0' })
    expect(result.text.split('\n').slice(0, 3)).toEqual([
      'migrate_check: demo-lib 3.0.0 → 5.0.0; notes from node_modules/demo-lib/CHANGELOG.md.',
      'The installed copy is 4.0.0, older than 5.0.0, so its changelog stops at 4.0.0. Install 5.0.0 first for the newer notes.',
      '2 versions in range (4.0.0, 3.1.0): 5 notes, 3 of them about something that breaks, is removed, renamed, or deprecated.',
    ])
  })

  it('reports a changelog with no entry in range, and an installed copy with no changelog', async () => {
    const old = await setup(await project(nodeProject({}, '## 3.1.0\n- a\n## 3.0.0\n- b\n')))
    const stale = await check(old, { package: 'demo-lib', from: '3.1.0' })
    expect(stale.value).toMatchObject({ status: 'no-entries', changelog: 'node_modules/demo-lib/CHANGELOG.md', places: 0 })
    expect(stale.text).toBe([
      'migrate_check: demo-lib 3.1.0 → 4.0.0 (the installed version); notes from node_modules/demo-lib/CHANGELOG.md.',
      'The changelog has no entry after 3.1.0 up to 4.0.0; its versions run from 3.0.0 to 3.1.0.',
    ].join('\n'))
    const bare = await setup(await project(nodeProject({ 'node_modules/demo-lib/CHANGELOG': 'Nothing versioned here.\n' }, '')))
    const missing = await check(bare, { package: 'demo-lib', from: '3.0.0', to: '5.0.0' })
    expect(missing.value).toMatchObject({ status: 'no-changelog', places: 0 })
    expect(missing.text).toBe([
      'migrate_check: demo-lib 3.0.0 → 5.0.0. The installed copy ships no changelog (looked for CHANGELOG, CHANGES, HISTORY, NEWS, and RELEASES files in node_modules/demo-lib).',
      'The installed copy is 4.0.0, older than 5.0.0, so its changelog stops at 4.0.0. Install 5.0.0 first for the newer notes.',
      'Read its release notes for the versions after 3.0.0, then call api_lookup for the names this project uses.',
    ].join('\n'))
    const big = await setup(await project(nodeProject()), { maxChangelogBytes: 200 })
    expect((await check(big, { package: 'demo-lib', from: '3.0.0' })).value.status).toBe('no-changelog')
  })

  it('reads a monorepo package from its own folder, and finds nothing in a folder that is not there', async () => {
    const files = Object.fromEntries(Object.entries(nodeProject()).map(([path, text]) => [`packages/app/${path}`, text]))
    const ctx = await setup(await project({ ...files, 'src/root.ts': "import { parse } from 'demo-lib'\n" }))
    const result = await check(ctx, { package: 'demo-lib', from: '3.0.0', path: 'packages\\app' })
    expect(result.text).toContain('notes from packages/app/node_modules/demo-lib/CHANGELOG.md.')
    expect(result.text).toContain('- packages/app/src/main.ts:3 (`parse`)')
    expect(result.text).not.toContain('src/root.ts')
    const lost = await check(await setup(await project(nodeProject())), { package: 'demo-lib', from: '3.0.0', path: 'missing' })
    expect(lost.text).toContain('No JavaScript or TypeScript file here imports demo-lib')
  })

  it('fails when the versions are out of order, the package is missing, or no version is known', async () => {
    const ctx = await setup(await project(nodeProject()))
    expect((await check(ctx, { package: 'demo-lib', from: '4.0.0' })).text).toContain('from (4.0.0) must be older than to (4.0.0)')
    expect((await check(ctx, { package: 'nothing', from: '1.0.0' })).text)
      .toContain('nothing is not installed here (no node_modules copy from the workspace root up, and no virtual environment in .venv, venv, env has it)')
    expect((await check(ctx, { package: 'nothing', from: '1.0.0', path: 'src' })).text)
      .toContain('(no node_modules copy from src up, and no virtual environment in src/.venv, src/venv, src/env, .venv, venv, env has it)')
    expect((await check(ctx, { package: 'demo-lib', from: '1.0.0', language: 'python' })).text).toContain('demo-lib is not installed here')
    expect((await check(ctx, { package: 'nothing', from: '1.0.0', language: 'node' })).text).toContain('nothing is not installed here')
    expect((await check(ctx, { package: 'demo-lib', from: 'one' })).isError).toBe(true)
    const unversioned = await setup(await project(nodeProject({}, CHANGELOG, null)))
    expect((await check(unversioned, { package: 'demo-lib', from: '1.0.0' })).text).toContain('the installed demo-lib states no version; pass to')
    expect((await check(unversioned, { package: 'demo-lib', from: '3.0.0', to: '4.0.0' })).value.status).toBe('ok')
  })

  it('reads a Python distribution’s notes from its METADATA and finds the modules that import it', async () => {
    const site = 'venv/lib/python3.12/site-packages'
    const root = await project({
      '.venv/lib/python3.12/site-packages/other/__init__.py': '',
      [`${site}/requests/__init__.py`]: 'def get(url): ...\n',
      [`${site}/requests-2.31.0.dist-info/METADATA`]: [
        'Metadata-Version: 2.1', 'Name: requests', 'Version: 2.31.0', '', 'Release History', '===============', '',
        '2.31.0 (2023-05-22)', '-------------------', '', '- Removed `Session.legacy_get()`.', '',
        '2.30.0 (2023-05-03)', '-------------------', '', '- Added `timeout` defaults.', '',
      ].join('\n'),
      'app/client.py': 'import os, requests\n\nresponse = requests.Session().legacy_get("https://example.test")\n',
      'app/plain.py': 'print("no import")\n',
      'app/notes.md': 'import requests\n',
    })
    const ctx = await setup(root)
    const result = await check(ctx, { package: 'requests', from: '2.29.0', language: 'python', all: true })
    expect(result.value).toMatchObject({ status: 'ok', language: 'python', installed: '2.31.0', places: 1 })
    expect(result.text).toBe([
      `migrate_check: requests 2.29.0 → 2.31.0 (the installed version); notes from ${site}/requests-2.31.0.dist-info/METADATA.`,
      '2 versions in range (2.31.0, 2.30.0): 2 notes, 1 of them about something that breaks, is removed, renamed, or deprecated.',
      '',
      'Code that uses a name those notes mention: 1 place in 1 of the 1 file that imports requests.',
      '- app/client.py:3 (`Session`, `legacy_get`): response = requests.Session().legacy_get("https://example.test")',
      '',
      'Notes about something that breaks or goes away, newest first:',
      '- 2.31.0: Removed `Session.legacy_get()`.',
      '',
      'Other notes, newest first:',
      '- 2.30.0: Added `timeout` defaults.',
    ].join('\n'))
    await writeFile(join(root, site, 'requests-2.31.0.dist-info/METADATA'), 'Name: requests\nVersion: 2.31.0\n')
    expect((await check(ctx, { package: 'requests', from: '2.29.0' })).text).toBe([
      `migrate_check: requests 2.29.0 → 2.31.0 (the installed version). The installed copy ships no changelog (looked for CHANGELOG, CHANGES, HISTORY, NEWS, and RELEASES files in ${site}/requests-2.31.0.dist-info, ${site}/requests and its METADATA).`,
      'Read its release notes for the versions after 2.29.0, then call api_lookup for the names this project uses.',
    ].join('\n'))
  })

  it('reads the changelog in a Python module folder when there is no dist-info folder', async () => {
    const site = 'env/lib/python3.11/site-packages'
    const ctx = await setup(await project({
      [`${site}/tinylib/__init__.py`]: '',
      [`${site}/tinylib/CHANGES.rst`]: '1.1.0\n=====\n\n* Renamed ``load`` to ``read``.\n',
    }))
    expect((await check(ctx, { package: 'tinylib', from: '1.0.0' })).text).toContain('the installed tinylib states no version; pass to')
    const result = await check(ctx, { package: 'tinylib', from: '1.0.0', to: '1.1.0' })
    expect(result.value).toMatchObject({ status: 'ok', language: 'python', changelog: `${site}/tinylib/CHANGES.rst` })
    expect(result.value.installed).toBeUndefined()
    expect(result.text).toContain('No Python file here imports tinylib')
  })

  it('reads a single-file Python module whose notes are in its dist-info folder', async () => {
    const site = '.venv/lib/python3.12/site-packages'
    const ctx = await setup(await project({
      [`${site}/six.py`]: 'def ensure_str(value): ...\n',
      [`${site}/six-1.17.0.dist-info/METADATA`]: 'Name: six\nVersion: 1.17.0\n',
      [`${site}/six-1.17.0.dist-info/CHANGES`]: 'Changelog for six\n\n1.17.0\n------\n\n- Removed `moves.urllib_robotparser`.\n',
      'tool.py': 'from six.moves import urllib_robotparser\n',
    }))
    const result = await check(ctx, { package: 'six', from: '1.16.0' })
    expect(result.value).toMatchObject({ status: 'ok', changelog: `${site}/six-1.17.0.dist-info/CHANGES`, places: 1 })
    expect(result.text).toContain('- tool.py:1 (`moves`, `urllib_robotparser`): from six.moves import urllib_robotparser')
  })
})
