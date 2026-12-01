import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execa } from 'execa'
import { describe, expect, it } from 'vitest'
import {
  isSupportedNodeVersion,
  parseNodeVersion,
  unsupportedNodeMessage,
} from '../src/node-version.ts'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const cliManifest = fileURLToPath(new URL('../package.json', import.meta.url))
const fakeOldNode = fileURLToPath(new URL('./fixtures/node-22.17.mjs', import.meta.url))
const builtBin = join(repoRoot, 'apps/cli/lib/bin.js')
const required = (JSON.parse(readFileSync(cliManifest, 'utf8')) as { engines: { node: string } }).engines.node

/**
 * Runs an entry under the fake 22.17.0 runtime and returns its status and streams.
 * @param script - the file to run.
 * @param env - extra environment for the child.
 * @param args - arguments after the script.
 * @returns the exit code, stdout and stderr.
 */
async function runOnOldNode(
  script: string,
  env: Readonly<Record<string, string>>,
  args: readonly string[] = [],
): Promise<{ code: number | undefined; stdout: string; stderr: string }> {
  const result = await execa(process.execPath, ['--import', pathToFileURL(fakeOldNode).href, script, ...args], {
    cwd: repoRoot,
    reject: false,
    stripFinalNewline: false,
    timeout: 60_000,
    killSignal: 'SIGKILL',
    env: { TRACEAGENT_LANG: '', ...env },
  })
  return { code: result.exitCode, stdout: result.stdout, stderr: result.stderr }
}

describe('parseNodeVersion', () => {
  it('reads dotted versions and treats absent parts as zero', () => {
    expect(parseNodeVersion('24.21.0')).toEqual({ major: 24, minor: 21, patch: 0 })
    expect(parseNodeVersion('22.19')).toEqual({ major: 22, minor: 19, patch: 0 })
    expect(parseNodeVersion(' 26 ')).toEqual({ major: 26, minor: 0, patch: 0 })
  })

  it('rejects anything that is not a version', () => {
    expect(() => parseNodeVersion('v22.19.0')).toThrow(/not a Node\.js version/u)
    expect(() => parseNodeVersion('')).toThrow(TypeError)
  })
})

describe('isSupportedNodeVersion', () => {
  it('admits the published engines range and nothing below it', () => {
    expect(required).toBe('^22.19.0 || >=24.0.0')
    expect(isSupportedNodeVersion('22.17.0', required)).toBe(false)
    expect(isSupportedNodeVersion('22.19.0', required)).toBe(true)
    expect(isSupportedNodeVersion('22.21.3', required)).toBe(true)
    expect(isSupportedNodeVersion('23.11.0', required)).toBe(false)
    expect(isSupportedNodeVersion('24.0.0', required)).toBe(true)
    expect(isSupportedNodeVersion('26.4.1', required)).toBe(true)
  })

  it('reads a caret as semver does, including below 1.0.0', () => {
    expect(isSupportedNodeVersion('0.5.9', '^0.5.0')).toBe(true)
    expect(isSupportedNodeVersion('0.6.0', '^0.5.0')).toBe(false)
    expect(isSupportedNodeVersion('1.9.0', '^1.2.3')).toBe(true)
    expect(isSupportedNodeVersion('2.0.0', '^1.2.3')).toBe(false)
  })

  it('reads a whitespace-separated comparator set and a `||` union', () => {
    expect(isSupportedNodeVersion('22.19.0', '>=22.19.0 <23')).toBe(true)
    expect(isSupportedNodeVersion('23.0.0', '>=22.19.0 <23')).toBe(false)
    expect(isSupportedNodeVersion('24.0.0', '<22 || >23')).toBe(true)
  })

  it('rejects a range it cannot read instead of guessing', () => {
    expect(() => isSupportedNodeVersion('24.0.0', '~24')).toThrow(/not a Node\.js version/u)
    expect(() => isSupportedNodeVersion('24.0.0', '')).toThrow(/empty engines\.node range/u)
  })
})

describe('unsupportedNodeMessage', () => {
  const requirement = { detected: '22.17.0', required }

  it('names the detected version, the required range, and how to install a supported one', () => {
    const english = unsupportedNodeMessage(requirement, false)
    expect(english).toContain('Node.js 22.17.0 is not supported')
    expect(english).toContain(required)
    expect(english).toContain('https://nodejs.org/en/download')
    expect(english).toContain('22.17')
    expect(unsupportedNodeMessage(requirement, true)).toContain('Node.js 22.17.0 no es compatible')
  })

  it('ends in exactly one newline', () => {
    expect(unsupportedNodeMessage(requirement, false).endsWith('again.\n')).toBe(true)
    expect(unsupportedNodeMessage(requirement, true).endsWith('comando.\n')).toBe(true)
  })
})

describe('the launcher refuses an unsupported Node.js', () => {
  it.skipIf(!existsSync(builtBin))('prints the rejection and exits nonzero from the built bin', async () => {
    for (const [language, spanish] of [['en', false], ['es', true]] as const) {
      const result = await runOnOldNode(builtBin, { TRACEAGENT_LANG: language }, ['--profile', 'web', '--help'])
      expect(result.code).not.toBe(0)
      expect(result.stdout).toBe('')
      expect(result.stderr).toBe(unsupportedNodeMessage({ detected: '22.17.0', required }, spanish))
    }
  }, 90_000)
})

describe('install.mjs refuses the same Node.js with the same text', () => {
  it('prints the launcher message in both languages', async () => {
    for (const [language, spanish] of [['en', false], ['es', true]] as const) {
      const result = await runOnOldNode(join(repoRoot, 'install.mjs'), { TRACEAGENT_LANG: language }, ['--check'])
      expect(result.code).not.toBe(0)
      expect(result.stdout).toContain('TraceAgent installer (check only)')
      expect(result.stderr).toBe(unsupportedNodeMessage({ detected: '22.17.0', required }, spanish))
    }
  }, 90_000)
})
