import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { computeModuleGraphOutputs, renderModuleGraph, writeModuleGraph } from './gen-module-graph.ts'
import { collectPackageGraph } from './package-graph.ts'
import { assertNoFrozenChineseOutputs, isFrozenChineseArtifact } from './translation-pairing-record.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture(packages: Readonly<Record<string, readonly string[]>>): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-package-graph-'))
  roots.push(root)
  for (const [name, dependencies] of Object.entries(packages)) {
    const directory = join(root, 'packages', 'client', name)
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, 'package.json'), `${JSON.stringify({
      name: `@eddym06/traceagent-${name}`,
      peerDependencies: Object.fromEntries(dependencies.map(dependency => [
        `@eddym06/traceagent-${dependency}`,
        'workspace:^',
      ])),
    }, null, 2)}\n`)
  }
  return root
}

describe('collectPackageGraph', () => {
  it('orders packages after their dependencies', () => {
    const root = fixture({ application: ['feature'], feature: ['foundation'], foundation: [] })

    expect(collectPackageGraph(root, ['client'], 'fixture').map(pkg => pkg.short))
      .toEqual(['foundation', 'feature', 'application'])
  })

  it('keeps a dependency cycle together and before its consumers', () => {
    const root = fixture({ consumer: ['left'], left: ['right'], right: ['left'], foundation: [] })

    expect(collectPackageGraph(root, ['client'], 'fixture').map(pkg => pkg.short))
      .toEqual(['foundation', 'left', 'right', 'consumer'])
  })

  it('rejects a missing in-repo peer', () => {
    const root = fixture({ consumer: ['missing'] })

    expect(() => collectPackageGraph(root, ['client'], 'fixture'))
      .toThrow('fixture: @eddym06/traceagent-consumer references missing in-repo peer @eddym06/traceagent-missing')
  })
})

describe('renderModuleGraph', () => {
  it('renders the peer edge in the English graph only', () => {
    const packages = [
      { short: 'provider', name: '@eddym06/traceagent-provider', group: 'core', rel: 'packages/core/provider', deps: [] },
      { short: 'consumer', name: '@eddym06/traceagent-consumer', group: 'core', rel: 'packages/core/consumer', deps: ['provider'] },
    ]

    const english = renderModuleGraph(packages)

    expect(english).toContain('# Shared-instance dependency graph')
    expect(english).toContain('pkg_consumer --> pkg_provider')
    expect(english).toContain('| [`consumer`](../packages/core/consumer) | `core` | [`provider`](../packages/core/provider) |')
  })

  it('never emits or checks frozen Chinese artifacts', () => {
    const root = fixture({ consumer: ['provider'], provider: [] })
    const outputs = computeModuleGraphOutputs(root)

    expect([...outputs.keys()]).toEqual(['docs/module-graph.md'])
    expect(() => { assertNoFrozenChineseOutputs('fixture', ['docs/a.md', 'docs/a.zh.md']) })
      .toThrow('refusing to write or check frozen Chinese artifact(s): docs/a.zh.md')
    expect(() => { assertNoFrozenChineseOutputs('fixture', ['docs/a.i18n.yaml']) }).toThrow('docs/a.i18n.yaml')
    expect(isFrozenChineseArtifact('docs/subsystems/x.md')).toBe(false)
  })

  it('leaves a pre-existing frozen counterpart untouched when writing', () => {
    const root = fixture({ consumer: ['provider'], provider: [] })
    mkdirSync(join(root, 'docs'), { recursive: true })
    writeFileSync(join(root, 'docs/module-graph.zh.md'), 'frozen\n')
    writeFileSync(join(root, 'docs/module-graph.i18n.yaml'), 'frozen\n')

    expect(writeModuleGraph(root)).toEqual(['docs/module-graph.md'])
    expect(readFileSync(join(root, 'docs/module-graph.zh.md'), 'utf8')).toBe('frozen\n')
    expect(readFileSync(join(root, 'docs/module-graph.i18n.yaml'), 'utf8')).toBe('frozen\n')
  })
})
