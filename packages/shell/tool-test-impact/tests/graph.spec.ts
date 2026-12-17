import { describe, expect, it } from 'vitest'
import {
  affectedTests, importGraph, isTestFile, languageOf, nodeSpecifiers, normalize, pythonImports, resolveNode, resolvePython,
} from '../src/graph.ts'
import type { Workspace, WorkspacePackage } from '../src/graph.ts'

function workspace(files: string[], packages: WorkspacePackage[] = []): Workspace {
  return { files: new Set(files), packages: new Map(packages.map(pkg => [pkg.name, pkg])) }
}

describe('file kinds', () => {
  it('tells the language and the test files apart', () => {
    expect(languageOf('a/b.py')).toBe('python')
    expect(languageOf('a/b.d.ts')).toBeUndefined()
    expect(languageOf('a/b.mts')).toBe('node')
    expect(languageOf('README.md')).toBeUndefined()
    expect(isTestFile('src/a.test.ts')).toBe(true)
    expect(isTestFile('src/a.spec.mjs')).toBe(true)
    expect(isTestFile('src/__tests__/a.ts')).toBe(true)
    expect(isTestFile('src/a.ts')).toBe(false)
    expect(isTestFile('tests/test_a.py')).toBe(true)
    expect(isTestFile('tests/a_test.py')).toBe(true)
    expect(isTestFile('tests/helpers.py')).toBe(false)
    expect(isTestFile('fixtures/a.test.json')).toBe(false)
  })

  it('normalizes slash paths', () => {
    expect(normalize('./a/./b/../c')).toBe('a/c')
    expect(normalize('../../a')).toBe('../../a')
    expect(normalize('a/../../b')).toBe('../b')
  })
})

describe('imports', () => {
  it('reads every kind of Node import once', () => {
    const text = [
      'import a from \'./a\'',
      'import \'./side-effect\'',
      'export { b } from "./b.js"',
      'const c = await import( \'./c\' )',
      'const d = require("./d")',
      'vi.mock(\'./e\')',
      'jest.mock("./e")',
      'import type { F } from \'./a\'',
    ].join('\n')
    expect(nodeSpecifiers(text)).toEqual(['./a', './side-effect', './b.js', './c', './d', './e'])
  })

  it('reads Python imports, with aliases, lists, and parentheses', () => {
    const text = [
      'import os, pkg.mod as m',
      '  import json',
      'from . import sibling',
      'from ..pkg.sub import (one,',
      '    two as dos)',
      'from pkg import *  # all',
    ].join('\n')
    expect(pythonImports(text)).toEqual([
      { module: 'os', level: 0, names: [] },
      { module: 'pkg.mod', level: 0, names: [] },
      { module: 'json', level: 0, names: [] },
      { module: '', level: 1, names: ['sibling'] },
      { module: 'pkg.sub', level: 2, names: ['one', 'two'] },
      { module: 'pkg', level: 0, names: [] },
    ])
  })
})

describe('resolveNode', () => {
  const files = [
    'src/a.ts', 'src/b.tsx', 'src/c/index.ts', 'src/d.mts', 'src/e.cjs',
    'packages/lib/package.json', 'packages/lib/src/index.ts', 'packages/lib/src/extra.ts', 'packages/lib/src/deep/x.ts',
    'packages/typed/src/main.ts', 'packages/plain/index.js', 'packages/root-string/lib/entry.js', 'packages/conditional/src/node.ts',
  ]
  const ws = workspace(files, [
    { name: '@x/lib', dir: 'packages/lib', manifest: { exports: { '.': './dist/index.js', './extra': { types: './dist/types/extra.d.ts' }, './deep/*': './dist/deep/*.js' } } },
    { name: 'typed', dir: 'packages/typed', manifest: { types: './lib/main.d.ts' } },
    { name: 'plain', dir: 'packages/plain', manifest: {} },
    { name: 'root-string', dir: 'packages/root-string', manifest: { exports: './lib/entry.js' } },
    { name: 'conditional', dir: 'packages/conditional', manifest: { exports: { '.': { import: null, node: './src/node.ts' } } } },
    { name: 'empty', dir: 'packages/empty', manifest: { exports: ['./nothing.js'] } },
  ])

  it('resolves relative paths with extensions, JavaScript extensions on TypeScript sources, and index files', () => {
    expect(resolveNode('src/x.ts', './a', ws)).toEqual(['src/a.ts'])
    expect(resolveNode('src/x.ts', './a.js', ws)).toEqual(['src/a.ts'])
    expect(resolveNode('src/x.ts', './b.jsx', ws)).toEqual(['src/b.tsx'])
    expect(resolveNode('src/x.ts', './d.mjs', ws)).toEqual(['src/d.mts'])
    expect(resolveNode('src/x.ts', './e.cjs', ws)).toEqual(['src/e.cjs'])
    expect(resolveNode('src/x.ts', './c', ws)).toEqual(['src/c/index.ts'])
    expect(resolveNode('src/x.ts', './missing', ws)).toEqual([])
    expect(resolveNode('src/x.ts', 'lodash', ws)).toEqual([])
  })

  it('resolves workspace packages through exports, types, main, and the usual source folders', () => {
    expect(resolveNode('a.ts', '@x/lib', ws)).toEqual(['packages/lib/src/index.ts'])
    expect(resolveNode('a.ts', '@x/lib/extra', ws)).toEqual(['packages/lib/src/extra.ts'])
    expect(resolveNode('a.ts', '@x/lib/deep/x', ws)).toEqual(['packages/lib/src/deep/x.ts'])
    expect(resolveNode('a.ts', '@x/lib/src/extra', ws)).toEqual(['packages/lib/src/extra.ts'])
    expect(resolveNode('a.ts', '@x/lib/none', ws)).toEqual([])
    expect(resolveNode('a.ts', 'typed', ws)).toEqual(['packages/typed/src/main.ts'])
    expect(resolveNode('a.ts', 'plain', ws)).toEqual(['packages/plain/index.js'])
    expect(resolveNode('a.ts', 'root-string', ws)).toEqual(['packages/root-string/lib/entry.js'])
    expect(resolveNode('a.ts', 'conditional', ws)).toEqual(['packages/conditional/src/node.ts'])
    expect(resolveNode('a.ts', 'empty', ws)).toEqual([])
    expect(resolveNode('a.ts', 'empty/sub', ws)).toEqual([])
  })
})

describe('resolvePython', () => {
  const files = new Set([
    'pkg/__init__.py', 'pkg/mod.py', 'pkg/sub/__init__.py', 'pkg/sub/one.py', 'src/lib/__init__.py', 'src/lib/core.py',
    'tests/helpers.py', 'tests/test_a.py', '__init__.py',
  ])

  it('resolves absolute imports from the root, src, and the file\'s folder, with parents and submodules', () => {
    expect(resolvePython('tests/test_a.py', { module: 'pkg.sub', level: 0, names: ['one', 'thing'] }, files).sort())
      .toEqual(['pkg/__init__.py', 'pkg/sub/__init__.py', 'pkg/sub/one.py'])
    expect(resolvePython('tests/test_a.py', { module: 'lib.core', level: 0, names: [] }, files).sort()).toEqual(['src/lib/__init__.py', 'src/lib/core.py'])
    expect(resolvePython('tests/test_a.py', { module: 'helpers', level: 0, names: [] }, files)).toEqual(['tests/helpers.py'])
    expect(resolvePython('tests/test_a.py', { module: 'os', level: 0, names: [] }, files)).toEqual([])
  })

  it('resolves relative imports, and never the importing file itself', () => {
    expect(resolvePython('pkg/sub/one.py', { module: '', level: 1, names: ['one'] }, files)).toEqual(['pkg/sub/__init__.py'])
    expect(resolvePython('pkg/sub/one.py', { module: 'mod', level: 2, names: [] }, files)).toEqual(['pkg/mod.py'])
    expect(resolvePython('pkg/mod.py', { module: '', level: 1, names: [] }, files)).toEqual(['pkg/__init__.py'])
  })
})

describe('affectedTests', () => {
  it('follows imports back from the changes, with the shortest chain, conftest files, and named data files', () => {
    const texts = new Map([
      ['src/a.ts', ''],
      ['src/b.ts', 'import \'./a\''],
      ['src/c.ts', 'import \'./b\''],
      ['tests/b.test.ts', 'import \'../src/b\''],
      ['tests/c.test.ts', 'import \'../src/c\'\nimport \'../src/b\''],
      ['tests/far.test.ts', 'import \'../src/c\''],
      ['tests/data.test.ts', 'readFileSync(\'fixtures/table.csv\')'],
      ['tests/own.test.ts', ''],
      ['pkg/tests/test_x.py', ''],
      ['other/test_y.py', ''],
      ['test_root.py', ''],
    ])
    const graph = importGraph(texts, workspace([...texts.keys()]))
    expect(graph.get('src/c.ts')).toEqual(['src/b.ts'])
    const changed = ['src/a.ts', 'tests/own.test.ts', 'pkg/conftest.py', 'fixtures/table.csv']
    expect(Object.fromEntries(affectedTests(changed, graph, texts))).toEqual({
      'pkg/tests/test_x.py': { kind: 'conftest', file: 'pkg/conftest.py' },
      'tests/b.test.ts': { kind: 'imports', chain: ['src/b.ts', 'src/a.ts'] },
      'tests/c.test.ts': { kind: 'imports', chain: ['src/b.ts', 'src/a.ts'] },
      'tests/data.test.ts': { kind: 'names', file: 'fixtures/table.csv' },
      'tests/far.test.ts': { kind: 'imports', chain: ['src/c.ts', 'src/b.ts', 'src/a.ts'] },
      'tests/own.test.ts': { kind: 'changed' },
    })
    const root = affectedTests(['conftest.py'], graph, texts)
    expect([...root.keys()]).toEqual(['other/test_y.py', 'pkg/tests/test_x.py', 'test_root.py'])
  })
})
