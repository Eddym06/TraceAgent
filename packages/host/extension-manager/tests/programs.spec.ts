import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { launchProgram, runProgram } from '../src/programs.ts'

afterEach(() => { vi.unstubAllEnvs() })

describe('programs', () => {
  it('runs a program to its end and keeps its output, without this process\'s secrets', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'sk-secret')
    const result = await runProgram(process.execPath, ['-e', 'console.log(process.env.DEEPSEEK_API_KEY ?? "no key"); console.error("why"); process.exitCode = 3'])
    expect(result).toEqual({ code: 3, stdout: 'no key\n', stderr: 'why\n' })
  })

  it('rejects when the system cannot start it', async () => {
    await expect(runProgram(join(tmpdir(), 'no-such-program'), [])).rejects.toThrow('ENOENT')
    await expect(launchProgram(join(tmpdir(), 'no-such-program'), [], {})).rejects.toThrow('ENOENT')
  })

  it('starts a program that goes on by itself, with the variables it needs', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'extension-programs-'))
    try {
      const file = join(folder, 'started')
      await launchProgram(process.execPath, ['-e', `require("node:fs").writeFileSync(${JSON.stringify(file)}, process.env.AGENT3D_PORT)`], { AGENT3D_PORT: '8123' })
      await vi.waitFor(async () => { expect(await readFile(file, 'utf8')).toBe('8123') }, { timeout: 10_000 })
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })
})
