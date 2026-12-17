import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import * as Scout from '../src/index.ts'
import {
  buildMap, formatMap, isSkippedFolder, makeTargets, packageJsonFacts, platformioEnvs, pnpmWorkspaceMembers, validateScoutArgs, walkTree,
} from '../src/index.ts'
import type { FolderLister, ScoutEntry } from '../src/index.ts'
import { cargoFacts, goModFacts, pyprojectFacts } from '../src/map.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-scout-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return root
}

async function setup(root: string, config: Scout.Config = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(Scout, config)
  return ctx
}

let counter = 0
const agent = (id: string, cwd: string) => ({ id, session: { id, header: { cwd } } })

async function scout(ctx: Context, args: unknown, who?: unknown): Promise<ToolExecutionResult & { text: string }> {
  const result = await ctx.tools.execute({
    callId: ToolCallId(`scout-${String(++counter)}`), name: 'scout', arguments: args, signal: new AbortController().signal,
    ...who === undefined ? {} : { agent: who as never },
  })
  return { ...result, text: result.content.map(block => (block.type === 'text' ? block.text : '')).join('') }
}

describe('manifest readers', () => {
  it('reads package.json names, scripts, workspaces and entry points', () => {
    expect(packageJsonFacts('package.json', '{"name":"app","scripts":{"build":"x","test":"y"},"workspaces":["packages/*"],"main":"lib/index.js","bin":{"app":"bin/app.js","n":3}}'))
      .toEqual({ path: 'package.json', kind: 'package.json', name: 'app', scripts: ['build', 'test'], members: ['packages/*'], entries: ['lib/index.js', 'bin/app.js'] })
    expect(packageJsonFacts('p', '{"workspaces":{"packages":["a",1]},"bin":"cli.js"}')).toEqual({ path: 'p', kind: 'package.json', members: ['a'], entries: ['cli.js'] })
    expect(packageJsonFacts('p', 'not json')).toEqual({ path: 'p', kind: 'package.json' })
    expect(packageJsonFacts('p', 'null')).toEqual({ path: 'p', kind: 'package.json' })
    expect(packageJsonFacts('p', '{"bin":3}')).toEqual({ path: 'p', kind: 'package.json' })
  })

  it('reads pyproject, Cargo, go.mod, pnpm workspaces, Makefile targets and PlatformIO envs', () => {
    expect(pyprojectFacts('p', '[project]\nname = "tool"\n\n[project.scripts]\ntool = "tool:main"\n"other" = "x"\n')).toMatchObject({ name: 'tool', scripts: ['tool', 'other'] })
    expect(pyprojectFacts('p', '[tool.poetry]\nname = \'poet\'\n[tool.poetry.scripts]\nrun = "a"')).toMatchObject({ name: 'poet', scripts: ['run'] })
    expect(pyprojectFacts('p', '[build-system]\nrequires = []')).toEqual({ path: 'p', kind: 'pyproject.toml' })
    expect(cargoFacts('c', '[package]\nname = "crate"\n[workspace]\nmembers = ["a", "b"]')).toMatchObject({ name: 'crate', members: ['a', 'b'] })
    expect(cargoFacts('c', '[workspace]\nmembers = "odd"')).toEqual({ path: 'c', kind: 'Cargo.toml' })
    expect(goModFacts('g', 'module example.com/x\n\ngo 1.22')).toMatchObject({ name: 'example.com/x' })
    expect(goModFacts('g', 'go 1.22')).toEqual({ path: 'g', kind: 'go.mod' })
    expect(pnpmWorkspaceMembers('packages:\n  - \'packages/*\'\n  - "apps/*" # apps\n  # note\nonlyBuilt: []\n  - stray')).toEqual(['packages/*', 'apps/*'])
    expect(makeTargets('.PHONY: all\nall: build\nbuild:\n\tgo build\nX := 1\nbuild: more\n%.o: %.c')).toEqual(['all', 'build'])
    expect(platformioEnvs('[platformio]\n[env:esp32dev]\n[env:uno]')).toEqual(['esp32dev', 'uno'])
  })
})

describe('walk', () => {
  it('passes over dependency, build and hidden folders but keeps .github', () => {
    expect(isSkippedFolder('node_modules')).toBe(true)
    expect(isSkippedFolder('.git')).toBe(true)
    expect(isSkippedFolder('.github')).toBe(false)
    expect(isSkippedFolder('src')).toBe(false)
  })

  it('stops at the depth and the entry budget, and leaves out folders it cannot list', async () => {
    const tree: Record<string, ScoutEntry[] | undefined> = {
      '': [{ name: 'a', type: 'directory' }, { name: 'z.txt', type: 'file' }, { name: 'link', type: 'other' }, { name: 'locked', type: 'directory' }],
      'a': [{ name: 'b', type: 'directory' }, { name: 'f.ts', type: 'file' }],
      'a/b': [{ name: 'c', type: 'directory' }, { name: 'g.ts', type: 'file' }],
      'locked': undefined,
    }
    const list: FolderLister = async path => tree[path]
    const deep = await walkTree(list, { maxDepth: 2, maxEntries: 100 })
    expect([...deep.folders.keys()]).toEqual(['', 'a', 'locked', 'a/b'])
    expect(deep.folders.get('')?.totalFiles).toBe(3)
    expect(deep.folders.get('a/b')?.folders).toEqual([])
    expect(deep.stopped).toBe(false)
    const short = await walkTree(list, { maxDepth: 6, maxEntries: 2 })
    expect(short.stopped).toBe(true)
    expect(short.fileCount).toBe(0)
  })
})

describe('scout', () => {
  const files = {
    'package.json': '{"name":"mono","main":"cli.js","scripts":{"build":"tsc","test":"vitest"},"workspaces":["packages/*"]}',
    'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
    'Makefile': 'all:\n\techo\n',
    'platformio.ini': '[env:esp32]\n',
    'App.sln': '',
    'README.md': '# mono',
    'AGENTS.md': 'rules',
    'docs/guide.txt': 'guide',
    '.github/workflows/ci.yml': 'on: push',
    '.gitlab-ci.yml': 'x',
    'packages/core/package.json': '{"name":"@mono/core","main":"lib/index.js"}',
    'packages/core/src/index.ts': 'export {}',
    'packages/core/src/util.ts': 'export {}',
    'packages/py/pyproject.toml': '[project]\nname = "py-tool"\n',
    'packages/py/main.py': 'print()',
    'packages/rust/Cargo.toml': '[package]\nname = "crate"\n',
    'packages/go/go.mod': 'module ex.com/go\n',
    'packages/go/main.go': 'package main',
    'hw/top.v': 'module top; endmodule',
    'node_modules/dep/index.js': '',
    'packages/core/node_modules/dep/index.js': '',
    '.git/HEAD': 'ref',
    'notes.unknownext': '',
  }

  it('maps the workspace once and keeps the map for the session', async () => {
    const root = await project(files)
    const ctx = await setup(root)
    const first = await scout(ctx, {}, agent('s1', root))
    expect(first.isError).toBe(false)
    expect(first.text).toMatch(/^Map of the workspace: \d+ files in \d+ folders\./)
    expect(first.text).toContain('Not walked: .git, node_modules.')
    expect(first.text).toContain('Languages: ')
    expect(first.text).toContain('Verilog 1')
    expect(first.text).toContain('- package.json: mono; members: packages/*; scripts: build, test')
    expect(first.text).toContain('- pnpm-workspace.yaml (packages/*)')
    expect(first.text).toContain('- Makefile (targets: all)')
    expect(first.text).toContain('- platformio.ini (envs: esp32)')
    expect(first.text).toContain('- App.sln')
    expect(first.text).toContain('Packages (4):')
    expect(first.text).toContain('- packages/core: @mono/core')
    expect(first.text).toContain('- packages/py: py-tool')
    expect(first.text).toContain('Entry points: cli.js, ')
    expect(first.text).toContain('packages/go/main.go')
    expect(first.text).toContain('Docs: README.md, AGENTS.md, docs/ (1 files).')
    expect(first.text).toContain('CI: .github/workflows/ci.yml, .gitlab-ci.yml.')
    expect(first.text).toContain('packages/ (')
    expect(first.text).toContain('  core/ (3 files)')
    expect(first.text).not.toContain('    src/')
    await writeFile(join(root, 'packages/core/src/new.ts'), '')
    const kept = await scout(ctx, {}, agent('s1', root))
    expect(kept.text).toContain('Kept from earlier in this session')
    expect(kept.text).toContain('  core/ (3 files)')
    const fresh = await scout(ctx, { refresh: true }, agent('s1', root))
    expect(fresh.text).toContain('  core/ (4 files)')
    expect(fresh.text).not.toContain('Kept from earlier')
    const other = await scout(ctx, {}, agent('s2', root))
    expect(other.text).not.toContain('Kept from earlier')
    ctx.emit('session/disposed', { id: 's1' } as never)
    expect((await scout(ctx, {}, agent('s1', root))).text).not.toContain('Kept from earlier')
    const anonymous = await scout(ctx, {})
    expect(anonymous.isError).toBe(false)
    expect((await scout(ctx, {})).text).not.toContain('Kept from earlier')
  })

  it('maps one folder deeper, caps lists, and stops at the entry limit', async () => {
    const root = await project(files)
    const ctx = await setup(root, { maxChildren: 1, maxPackages: 1, maxEntries: 8, maxManifestBytes: 20 })
    const deep = await scout(ctx, { path: 'packages', depth: 3 }, agent('s', root))
    expect(deep.text).toMatch(/^Map of packages: /)
    expect(deep.text).toContain('stopped at the entry limit')
    expect(deep.text).toContain('more folders')
    const roomy = await setup(root, { maxChildren: 1, maxPackages: 1, maxManifestBytes: 5 })
    const capped = await scout(roomy, { depth: 3 }, agent('s', root))
    expect(capped.text).toContain('- … 3 more')
    expect(capped.text).toContain('- package.json\n')
    expect(capped.text).toContain('- Makefile\n')
    expect(capped.text).toContain('- platformio.ini\n')
    expect(capped.text).toContain('- pnpm-workspace.yaml\n')
  })

  it('refuses bad arguments, paths outside the workspace, and files', async () => {
    const root = await project({ 'a.txt': 'x' })
    const ctx = await setup(root)
    expect((await scout(ctx, { depth: 9 }, agent('s', root))).isError).toBe(true)
    expect((await scout(ctx, { path: '..' }, agent('s', root))).text).toContain('outside the workspace')
    expect((await scout(ctx, { path: 'a.txt' }, agent('s', root))).text).toContain('is not a folder')
    expect(() => { validateScoutArgs({ path: '' }) }).toThrow('non-empty')
    expect(() => { validateScoutArgs({ depth: 1.5 }) }).toThrow('whole number')
    const empty = await scout(ctx, {}, agent('s', root))
    expect(empty.text).toBe('Map of the workspace: 1 files in 1 folders.')
    expect((await scout(ctx, {}, agent('f', join(root, 'a.txt')))).text).toContain('. is not a folder')
  })

  it('leaves out folders it cannot list and names manifests it cannot read', async () => {
    const root = await project({ 'package.json': '{"name":"x"}', 'locked/a.ts': '', 'open/b.ts': '' })
    const ctx = await setup(root)
    const listDir = ctx.fs.listDir.bind(ctx.fs)
    vi.spyOn(ctx.fs, 'listDir').mockImplementation(async (target, signal) => {
      if (target.displayPath.endsWith('locked')) throw new Error('denied')
      return await listDir(target, signal)
    })
    vi.spyOn(ctx.fs, 'readText').mockRejectedValue(new Error('denied'))
    const result = await scout(ctx, {}, agent('s', root))
    expect(result.text).toContain('- package.json\n')
    expect(result.text).toContain('locked/ (0 files)')
    expect(result.text).toContain('open/ (1 files)')
  })

  it('registers its prompt section and its card', async () => {
    const root = await project({})
    const ctx = await setup(root)
    const assembly = await ctx.systemPrompt.assemble()
    expect(assembly.sections.find(section => section.name === 'tool:scout')?.text).toContain('call scout once before searching or reading')
    const tool = ctx.tools.get('scout')
    expect(tool?.presentCall?.({})).toEqual({ card: 'generic', title: 'scout', kind: 'read' })
    expect(tool?.presentCall?.({ path: 'src' })).toEqual({ card: 'generic', title: 'scout: src', kind: 'read' })
  })

  it('formats a map without optional parts', () => {
    const walk = { folders: new Map([['', { path: '', depth: 0, files: [], folders: [], totalFiles: 0 }]]), skipped: [], stopped: false, fileCount: 0 }
    expect(formatMap({ languages: [], rootManifests: [{ path: 'go.mod', kind: 'go.mod' }], markers: [], packages: [{ path: 'x', kind: 'go.mod' }], morePackages: 0, entries: [], docs: [], ci: [], tree: [] }, walk, 'x'))
      .toBe('Map of x: 0 files in 1 folders.\n\nBuild and manifests:\n- go.mod\n\nPackages (1):\n- x')
    expect(buildMap).toBeTypeOf('function')
  })
})
