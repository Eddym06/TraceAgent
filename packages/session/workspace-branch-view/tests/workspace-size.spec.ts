import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { measureWorkspace } from '../src/index.ts'

const temporaryPaths: string[] = []

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-measure-'))
  temporaryPaths.push(root)
  await mkdir(join(root, 'a', 'b'), { recursive: true })
  await mkdir(join(root, 'node_modules', 'dep'), { recursive: true })
  await mkdir(join(root, '.git'))
  await writeFile(join(root, 'one.txt'), Buffer.alloc(100))
  await writeFile(join(root, 'a', 'two.txt'), Buffer.alloc(200))
  await writeFile(join(root, 'a', 'b', 'three.txt'), Buffer.alloc(300))
  await writeFile(join(root, 'node_modules', 'dep', 'big.bin'), Buffer.alloc(100_000))
  await writeFile(join(root, '.git', 'objects'), Buffer.alloc(100_000))
  return root
}

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('counts files and bytes with the copy exclusions and reports a workspace within its limits', async () => {
  const root = await workspace()
  await writeFile(join(root, 'weights.pt'), Buffer.alloc(4096))
  await writeFile(join(root, 'large.dat'), 'x')
  await truncate(join(root, 'large.dat'), 32 * 1024 * 1024 + 1)
  await mkdir(join(root, '.venv'))
  await writeFile(join(root, '.venv', 'library.py'), Buffer.alloc(4096))
  await expect(measureWorkspace(root, { maxBytes: 1000, maxFiles: 10 })).resolves.toEqual({ exceeded: false, files: 3, bytes: 600 })
})

it('counts a symlink as a file without following it', async () => {
  const root = await workspace()
  await symlink(join(root, 'one.txt'), join(root, 'link'))
  const measured = await measureWorkspace(root, { maxBytes: 1000, maxFiles: 10 })
  expect(measured).toEqual({ exceeded: false, files: 4, bytes: 600 })
})

it('stops at the first limit passed and says so', async () => {
  const root = await workspace()
  const byBytes = await measureWorkspace(root, { maxBytes: 250, maxFiles: 10 })
  expect(byBytes.exceeded).toBe(true)
  const byFiles = await measureWorkspace(root, { maxBytes: 1_000_000, maxFiles: 2 })
  expect(byFiles.exceeded).toBe(true)
  expect(byFiles.files).toBeLessThanOrEqual(4)
})

it('stops the walk when a limit is passed, allowing already scheduled probes to finish', async () => {
  const root = await workspace()
  const listed: string[] = []
  const stated: string[] = []
  const { readdir, lstat } = await import('node:fs/promises')
  const measured = await measureWorkspace(root, { maxBytes: 1_000_000, maxFiles: 0 }, {
    files: {
      readdir: async (path, options) => { listed.push(path); return await readdir(path, options) },
      lstat: async (path) => { stated.push(path); return await lstat(path) },
    },
  })
  expect(measured.exceeded).toBe(true)
  // Files need a size probe before the limit can distinguish excluded assets;
  // concurrent directory walks can already have scheduled their own probes.
  expect(stated.length).toBeLessThanOrEqual(3)
  expect(listed.length).toBeLessThan(4)
})

it('runs its reads through the given limiter', async () => {
  const root = await workspace()
  let runs = 0
  await measureWorkspace(root, { maxBytes: 1000, maxFiles: 10 }, { limiter: { run: (task) => { runs += 1; return task() } } })
  expect(runs).toBeGreaterThanOrEqual(6)
})
