/**
 * The verify-cordis-config metadata contract: `disabled` is the one entry
 * metadata field whose `!!js` expression the Loader interpolates; every other
 * metadata field must stay static, and a disabled expression must parse.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  bundleManifestPaths,
  bundlePluginDependencyErrors,
  metadataExpressionErrors,
  packageTestFixtureDependencyErrors,
  packageTestPluginDependencyErrors,
  resolveConfigRoot,
  validatePresetPlaneSeparation,
  validateShippedPresetParity,
} from './verify-cordis-config.ts'

describe('verify-cordis-config metadata expressions', () => {
  it('accepts a disabled !!js expression', () => {
    const problems = metadataExpressionErrors(
      { id: 'tool-bash', name: '@eddym06/traceagent-tool-bash', disabled: { __jsExpr: "process.platform === 'win32'" } },
      '[0]',
    )
    expect(problems).toEqual([])
  })

  it('rejects an expression in a static metadata field', () => {
    const problems = metadataExpressionErrors({ id: { __jsExpr: 'process.platform' }, name: 'pkg' }, '[0]')
    expect(problems).toContain('[0].id: !!js is not interpolated here')
  })

  it('rejects an expression nested below disabled (only the field itself interpolates)', () => {
    const problems = metadataExpressionErrors(
      { id: 'tool-bash', name: 'pkg', disabled: { when: { __jsExpr: 'process.platform' } } },
      '[0]',
    )
    expect(problems).toContain('[0].disabled.when: !!js is not interpolated here')
  })

  it('rejects a disabled expression that does not parse (the loader would fail the boot)', () => {
    const problems = metadataExpressionErrors(
      { id: 'tool-bash', name: 'pkg', disabled: { __jsExpr: 'process.platform ===' } },
      '[0]',
    )
    expect(problems.some(problem => problem.includes('[0].disabled: disabled expression does not parse'))).toBe(true)
  })
})

describe('shipped agent preset synchronization', () => {
  it('keeps every preset row off the host plane it would double-mount', () => {
    // Every tool a preset contributes is also a base row for the profiles that
    // have no roster, so the Web overlay must disable each one it moves.
    expect(validatePresetPlaneSeparation()).toEqual([])
  })

  it('keeps `ask`, `plan` and `creator` at least as complete as `agent`', () => {
    expect(validateShippedPresetParity()).toEqual([])
  })

  it('rejects a mode that omits a row `agent` declares', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'dsh-preset-parity-'))
    try {
      const presetRoot = join(fixture, 'packages/preset/agent-presets/presets')
      for (const [id, body] of [
        ['agent', "- id: shared-tool\n  name: '@eddym06/traceagent-shared'\n"],
        ['ask', ''],
        ['plan', "- id: shared-tool\n  name: '@eddym06/traceagent-shared'\n"],
        ['creator', "- id: shared-tool\n  name: '@eddym06/traceagent-shared'\n"],
      ] as const) {
        mkdirSync(join(presetRoot, id), { recursive: true })
        writeFileSync(join(presetRoot, id, 'agent.cordis.yml'), body)
      }

      const problems = validateShippedPresetParity(fixture)

      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain('presets/ask/agent.cordis.yml: row "shared-tool" is declared by the `agent` preset but missing here')
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })

  it('rejects a preset row that the host composition still runs', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'dsh-preset-plane-'))
    try {
      const write = (relative: string, body: string): void => {
        const full = join(fixture, relative)
        mkdirSync(join(full, '..'), { recursive: true })
        writeFileSync(full, body)
      }
      // The host runs both rows; the overlay moves only one of them behind the
      // preset, so the other stays active and must not also sit in a preset.
      write('packages/bundle/base/cordis.patch.yml', [
        '- id: shared-tool',
        "  name: '@eddym06/traceagent-shared'",
        '- id: leaked-tool',
        "  name: '@eddym06/traceagent-leaked'",
        '',
      ].join('\n'))
      write('packages/bundle/web-app/cordis.patch.yml', '- id: shared-tool\n  disabled: true\n')
      write('packages/preset/agent-presets/presets/agent/agent.cordis.yml', [
        '- id: shared-tool',
        "  name: '@eddym06/traceagent-shared'",
        '- id: leaked-tool',
        "  name: '@eddym06/traceagent-leaked'",
        '',
      ].join('\n'))

      const problems = validatePresetPlaneSeparation(fixture)

      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain('row "leaked-tool" is also active in the host composition')
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })
})

describe('workspace Bundle discovery and product dependency closures', () => {
  it('discovers a Bundle outside packages/bundle from its manifest declaration', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'dsh-bundle-discovery-'))
    try {
      const bundleDir = join(fixture, 'packages/subagent/example')
      const plainDir = join(fixture, 'packages/bundle/plain')
      mkdirSync(bundleDir, { recursive: true })
      mkdirSync(plainDir, { recursive: true })
      writeFileSync(join(bundleDir, 'package.json'), JSON.stringify({
        name: '@eddym06/traceagent-subagent-example',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      }))
      writeFileSync(join(plainDir, 'package.json'), JSON.stringify({
        name: '@eddym06/traceagent-plain',
      }))

      expect(bundleManifestPaths(fixture)).toEqual([
        'packages/subagent/example/package.json',
      ])
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })

  it('allows a Bundle to mount itself but rejects an undeclared plugin package', () => {
    const manifestPath = 'packages/subagent/example/package.json'
    const file = 'packages/subagent/example/cordis.patch.yml'
    const manifest = {
      name: '@eddym06/traceagent-subagent-example',
      dependencies: {},
    }
    const self = { file, name: '@eddym06/traceagent-subagent-example' }
    expect(bundlePluginDependencyErrors(manifestPath, manifest, [self])).toEqual([])
    expect(bundlePluginDependencyErrors(manifestPath, manifest, [
      self,
      { file, name: '@eddym06/traceagent-missing-plugin' },
    ])).toEqual([
      `${file}: @eddym06/traceagent-missing-plugin must be declared in ${manifestPath} dependencies`,
    ])
  })
})

describe('package-owned Loader test dependency closures', () => {
  it('requires package test configs to declare each named plugin they load', () => {
    const manifestPath = 'packages/example/owner/package.json'
    const file = 'packages/example/owner/tests/fixtures/cordis.yml'
    const manifest = {
      name: '@eddym06/traceagent-owner',
      dependencies: {},
      devDependencies: {
        '@eddym06/traceagent-declared': 'workspace:^',
      },
    }
    expect(packageTestPluginDependencyErrors(manifestPath, manifest, [
      { file, name: '@eddym06/traceagent-owner' },
      { file, name: '@eddym06/traceagent-declared' },
      { file, name: '@eddym06/traceagent-missing' },
    ])).toEqual([
      `${file}: @eddym06/traceagent-missing must be declared in ${manifestPath} dependencies or devDependencies`,
    ])
  })

  it('requires executable package test fixtures to declare their bare imports', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'dsh-package-test-entrypoint-'))
    try {
      const packageDir = join(fixture, 'packages/example/owner')
      const driverDir = join(packageDir, 'tests/fixtures/loader')
      mkdirSync(driverDir, { recursive: true })
      writeFileSync(join(packageDir, 'package.json'), JSON.stringify({
        name: '@eddym06/traceagent-owner',
        devDependencies: {
          '@eddym06/traceagent-declared': 'workspace:^',
        },
      }))
      writeFileSync(join(driverDir, 'driver.ts'), [
        "import '@eddym06/traceagent-owner'",
        "import '@eddym06/traceagent-declared'",
        "import '@eddym06/traceagent-missing'",
      ].join('\n'))
      writeFileSync(join(driverDir, 'cordis.yml'), '[]\n')
      writeFileSync(join(driverDir, 'fixture.mjs'), "import '@eddym06/traceagent-declared'\n")
      const unrelatedDir = join(packageDir, 'tests/fixtures/unrelated')
      mkdirSync(unrelatedDir, { recursive: true })
      writeFileSync(join(unrelatedDir, 'driver.ts'), "import '@eddym06/traceagent-unrelated'\n")

      expect(packageTestFixtureDependencyErrors(fixture)).toEqual([
        'packages/example/owner/tests/fixtures/loader/driver.ts: '
        + '@eddym06/traceagent-missing must be declared in '
        + 'packages/example/owner/package.json dependencies or devDependencies',
      ])
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })

  it('fails loud when package-owned Loader fixtures disappear from the scan', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'dsh-empty-package-test-entrypoint-'))
    try {
      expect(packageTestFixtureDependencyErrors(fixture)).toEqual([
        'package test fixture dependency scan found no package-owned Loader configs',
      ])
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })
})

describe('Cordis config root resolution', () => {
  it('returns an entry array unchanged', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'dsh-root-array-'))
    try {
      mkdirSync(join(fixture, 'cfg'), { recursive: true })
      writeFileSync(join(fixture, 'cfg', 'cordis.yml'), "- id: a\n  name: '@eddym06/traceagent-a'\n")
      const problems: string[] = []
      expect(resolveConfigRoot('cfg/cordis.yml', fixture, problems)).toHaveLength(1)
      expect(problems).toEqual([])
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })

  it('follows a scalar include root to the composition it names', () => {
    // The shipped ACP test profile is authored this way: its root file is one
    // relative path, and three e2e suites boot it as their `configPath`.
    const fixture = mkdtempSync(join(tmpdir(), 'dsh-root-include-'))
    try {
      mkdirSync(join(fixture, 'profile'), { recursive: true })
      mkdirSync(join(fixture, 'shared'), { recursive: true })
      writeFileSync(join(fixture, 'profile', 'cordis.yml'), '../shared/real.yml\n')
      writeFileSync(join(fixture, 'shared', 'real.yml'), "- id: real\n  name: '@eddym06/traceagent-real'\n")
      const problems: string[] = []
      const document = resolveConfigRoot('profile/cordis.yml', fixture, problems)
      expect(problems).toEqual([])
      expect(document).toEqual([{ id: 'real', name: '@eddym06/traceagent-real' }])
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })

  it('reports a root that is neither an entry array nor an include path', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'dsh-root-bad-'))
    try {
      mkdirSync(join(fixture, 'cfg'), { recursive: true })
      writeFileSync(join(fixture, 'cfg', 'cordis.yml'), 'id: not-a-list\n')
      const problems: string[] = []
      expect(resolveConfigRoot('cfg/cordis.yml', fixture, problems)).toBeUndefined()
      expect(problems).toEqual(['cfg/cordis.yml: root must be a Loader entry array or an include path'])
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })

  it('reports an include chain that points at a missing file', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'dsh-root-dangling-'))
    try {
      mkdirSync(join(fixture, 'cfg'), { recursive: true })
      writeFileSync(join(fixture, 'cfg', 'cordis.yml'), './absent.yml\n')
      const problems: string[] = []
      expect(resolveConfigRoot('cfg/cordis.yml', fixture, problems)).toBeUndefined()
      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain('cannot read include root cfg/absent.yml')
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })

  it('reports an include cycle instead of looping', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'dsh-root-cycle-'))
    try {
      mkdirSync(join(fixture, 'cfg'), { recursive: true })
      writeFileSync(join(fixture, 'cfg', 'cordis.yml'), './b.yml\n')
      writeFileSync(join(fixture, 'cfg', 'b.yml'), './cordis.yml\n')
      const problems: string[] = []
      expect(resolveConfigRoot('cfg/cordis.yml', fixture, problems)).toBeUndefined()
      expect(problems).toEqual(['cfg/cordis.yml: include root chain revisits cfg/cordis.yml'])
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })
})
