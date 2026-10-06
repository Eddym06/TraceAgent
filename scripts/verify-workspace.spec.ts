import { describe, expect, it } from 'vitest'
import {
  checkGeneratedDts,
  checkStaleImports,
  checkTsconfigCoverage,
  checkWorkspaceDeps,
  consumerAliases,
  exportsServe,
  importSpecifiers,
  packageOfSpecifier,
  readJsonc,
  verifyWorkspace,
  workspaceTarget,
  type WorkspacePackage,
} from './verify-workspace.ts'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const member = (rel: string, manifest: WorkspacePackage['manifest']): WorkspacePackage => ({ dir: `/repo/${rel}`, rel, manifest })

describe('verify-workspace', () => {
  it('resolves the target of workspace specifiers', () => {
    expect(workspaceTarget('@a/x', 'workspace:^')).toBe('@a/x')
    expect(workspaceTarget('@alias/x', 'workspace:@real/x@^')).toBe('@real/x')
    expect(workspaceTarget('alias', 'workspace:real@*')).toBe('real')
    expect(workspaceTarget('x', 'workspace:../x')).toBeUndefined()
  })

  it('rejects a workspace dependency whose target package does not exist', () => {
    const packages = [
      member('packages/a/a', { name: '@real/a', dependencies: { '@alias/b': 'workspace:@real/b@^' } }),
      member('packages/a/b', { name: '@real/b-renamed' }),
    ]
    const findings = checkWorkspaceDeps(packages)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.message).toContain('@real/b')
    expect(checkWorkspaceDeps([packages[1]!])).toEqual([])
  })

  it('maps each real package name to the alias its consumers use', () => {
    const packages = [member('packages/a/a', { name: '@real/a', peerDependencies: { '@alias/b': 'workspace:@real/b@^' } })]
    expect(consumerAliases(packages).get('@real/b')).toBe('@alias/b')
  })

  it('lists static, dynamic, and CommonJS specifiers without query strings', () => {
    const text = "import a from '@s/a'\nexport * from './b.ts'\nawait import('@s/c?worker')\nrequire('node:fs')\nimport '@s/d'"
    expect(importSpecifiers(text)).toEqual(['@s/a', './b.ts', '@s/c', 'node:fs', '@s/d'])
  })

  it('names the package of a specifier and ignores relative and builtin ones', () => {
    expect(packageOfSpecifier('@s/a/sub')).toBe('@s/a')
    expect(packageOfSpecifier('zod/v4')).toBe('zod')
    expect(packageOfSpecifier('./x')).toBeUndefined()
    expect(packageOfSpecifier('node:fs')).toBeUndefined()
    expect(packageOfSpecifier('fs')).toBeUndefined()
  })

  it('serves subpaths from exact and pattern export keys only', () => {
    const exportsField = { '.': './a.js', './types': './t.js', './src/*': './src/*' }
    expect(exportsServe(exportsField, './types')).toBe(true)
    expect(exportsServe(exportsField, './src/deep/x.ts')).toBe(true)
    expect(exportsServe(exportsField, './client')).toBe(false)
    expect(exportsServe('./a.js', '.')).toBe(false)
  })

  it('reads tsconfig-style JSON with comments and trailing commas', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'vw-')), 'tsconfig.json')
    writeFileSync(file, '{\n // note "not a comment" \n "a": "x // y", /* block */ "b": [1,],\n}\n')
    expect(readJsonc(file)).toEqual({ a: 'x // y', b: [1] })
  })

  it('rejects a package that exports lib/ but is neither referenced nor bundled from source', () => {
    const root = mkdtempSync(join(tmpdir(), 'vw-'))
    const make = (name: string, manifest: WorkspacePackage['manifest'], tsdown = false): WorkspacePackage => {
      const dir = join(root, 'packages', 'x', name)
      mkdirSync(join(dir, 'src'), { recursive: true })
      if (tsdown) writeFileSync(join(dir, 'tsdown.config.ts'), 'export default {}\n')
      return { dir, rel: `packages/x/${name}`, manifest }
    }
    const emits = make('emits', { name: '@x/emits', main: 'lib/index.js' })
    const bundled = make('bundled', { name: '@x/bundled', main: 'lib/index.js' }, true)
    const unlisted = make('unlisted', { name: '@x/unlisted' })
    const listed = make('listed', { name: '@x/listed' })
    const tscBundled = make('tsc-bundled', { name: '@x/tsc-bundled' }, true)
    writeFileSync(join(tscBundled.dir, 'tsdown.config.ts'), "export default bundle(['lib/types/index.js'])\n")
    const referenced = make('referenced', { name: '@x/referenced', main: 'lib/index.js' })
    const reach = {
      referenced: new Set([referenced.dir]),
      covered: ['packages/x/bundled/src/index.ts', 'packages/x/listed/src/index.ts', 'packages/x/tsc-bundled/src/index.ts'],
    }
    const findings = checkTsconfigCoverage([emits, bundled, unlisted, listed, referenced, tscBundled], reach)
    expect(findings.map(finding => finding.file)).toEqual([
      'packages/x/emits/package.json',
      'packages/x/unlisted/package.json',
      'packages/x/tsc-bundled/tsdown.config.ts',
    ])
  })

  it('rejects an undeclared legacy-scope import and a generated declaration with an unresolved import', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vw-'))
    mkdirSync(join(dir, 'src'))
    mkdirSync(join(dir, 'lib'))
    // Built from parts so this spec's own text is not a legacy-scope import.
    const [old, kept] = ['dsh-old', 'dsh-kept'].map(name => `@deepseek-ai/${name}`)
    writeFileSync(join(dir, 'src', 'a.ts'), `import { x } from '${old}'\nimport { y } from '${kept}'\n`)
    writeFileSync(
      join(dir, 'lib', 'typert.remote-client.d.ts'),
      "import type { A } from '@alias/self/types'\nimport type { B } from '@alias/missing'\nimport type { C } from './gone.ts'\n",
    )
    const pkg: WorkspacePackage = {
      dir,
      rel: 'packages/x/tmp',
      manifest: { name: '@real/self', dependencies: { [kept!]: 'workspace:^' } },
    }
    const other = member('packages/x/other', { name: '@real/o', dependencies: { '@alias/self': 'workspace:@real/self@^' } })
    const stale = checkStaleImports([pkg]).filter(finding => finding.file.endsWith('src/a.ts'))
    expect(stale.map(finding => finding.message)).toEqual([expect.stringContaining(old!)])
    const generated = checkGeneratedDts([pkg, other])
    expect(generated.map(finding => finding.message.split(',')[0])).toEqual([
      'imports @alias/missing',
      'imports ./gone.ts',
    ])
  })

  it('accepts the repository as it is checked in', () => {
    expect(verifyWorkspace({ generated: false })).toEqual([])
  }, 60_000)
})
