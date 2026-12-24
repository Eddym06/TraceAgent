import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { Context } from '@eddym06/cordis'
import { afterEach, expect, it } from 'vitest'
import LocalSubprocessRuntime from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

it('returns the first PATH match even when later directories also match', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ta-executable-lookup-')))
  roots.push(root)
  // More directories than one lookup batch, with matches in the last of the first batch and beyond it.
  const directories = Array.from({ length: 130 }, (_, index) => join(root, String(index)))
  for (const index of [63, 64, 129]) {
    await mkdir(directories[index]!)
    const file = join(directories[index]!, 'tool.exe')
    await writeFile(file, '')
    await chmod(file, 0o755)
  }
  // A directory with the command's name is not an executable.
  await mkdir(join(directories[3]!, 'tool.exe'), { recursive: true })
  const ctx = new Context()
  const fiber = await ctx.plugin(LocalSubprocessRuntime)
  const find = (paths: string[]): Promise<string> =>
    ctx.subprocess.resolveExecutable('tool.exe', { PATH: paths.join(delimiter) })
  expect(await find(directories)).toBe(join(directories[63]!, 'tool.exe'))
  expect(await find(directories.slice(64))).toBe(join(directories[64]!, 'tool.exe'))
  await expect(find(directories.slice(0, 63))).rejects.toThrow('was not found on PATH')
  await fiber.dispose()
})
