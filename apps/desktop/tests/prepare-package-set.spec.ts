import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertDesktopHostPackageFiles,
  selectDesktopPackageClosure,
  type PackedDesktopPackage,
} from '../scripts/prepare-package-set.ts'

function packed(name: string, manifest: Record<string, unknown> = {}): PackedDesktopPackage {
  return { tarball: `${name}.tgz`, manifest: { name, version: '1.0.0', ...manifest } }
}

describe('desktop package-set selection', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('does not select a packaging target when imported as a library', async () => {
    vi.stubEnv('TRACEAGENT_DESKTOP_TARGET_PLATFORM', 'linux')
    vi.stubEnv('TRACEAGENT_DESKTOP_TARGET_ARCH', 'x64')
    vi.resetModules()
    await expect(import('../scripts/prepare-package-set.ts')).resolves.toHaveProperty('prepareDesktopPackageSet')
  })

  it('includes only the available internal production closure', () => {
    const available = new Map<string, PackedDesktopPackage>([
      ['@eddym06/traceagent', packed('@eddym06/traceagent', {
        dependencies: { '@eddym06/traceagent-base': '^1.0.0', external: '^2.0.0' },
        optionalDependencies: { '@eddym06/platform-package': '1.0.0', '@eddym06/missing-platform': '1.0.0' },
      })],
      ['@eddym06/traceagent-desktop-host', packed('@eddym06/traceagent-desktop-host', {
        dependencies: { '@eddym06/traceagent': '^1.0.0' },
      })],
      ['@eddym06/traceagent-base', packed('@eddym06/traceagent-base', {
        peerDependencies: { '@eddym06/cordis': '^1.0.0' },
      })],
      ['@eddym06/cordis', packed('@eddym06/cordis')],
      ['@eddym06/platform-package', packed('@eddym06/platform-package')],
      ['@eddym06/unused', packed('@eddym06/unused')],
    ])
    expect(selectDesktopPackageClosure(available).map(entry => entry.manifest.name)).toEqual([
      '@eddym06/cordis',
      '@eddym06/platform-package',
      '@eddym06/traceagent',
      '@eddym06/traceagent-base',
      '@eddym06/traceagent-desktop-host',
    ])
  })

  it('rejects a required internal package absent from the packed release inputs', () => {
    const available = new Map<string, PackedDesktopPackage>([
      ['@eddym06/traceagent', packed('@eddym06/traceagent', {
        dependencies: { '@eddym06/traceagent-base': '^1.0.0' },
      })],
      ['@eddym06/traceagent-desktop-host', packed('@eddym06/traceagent-desktop-host', {
        dependencies: { '@eddym06/traceagent': '^1.0.0' },
      })],
    ])
    expect(() => selectDesktopPackageClosure(available)).toThrow(/unpacked internal package/u)
    expect(() => selectDesktopPackageClosure(new Map([
      ['@eddym06/traceagent', packed('@eddym06/traceagent')],
    ]))).toThrow(/omit @eddym06\/traceagent-desktop-host/u)
  })

  it('requires the Desktop Host entry and its packaged overlay', () => {
    const files = [
      'package/lib/index.js',
      'package/config/desktop.cordis.patch.yml',
    ]
    expect(() => {
      assertDesktopHostPackageFiles(files)
    }).not.toThrow()
    expect(() => {
      assertDesktopHostPackageFiles(files.slice(0, 1))
    }).toThrow(/desktop\.cordis\.patch\.yml/u)
    expect(() => {
      assertDesktopHostPackageFiles(files.slice(1))
    }).toThrow(/lib\/index\.js/u)
  })
})
