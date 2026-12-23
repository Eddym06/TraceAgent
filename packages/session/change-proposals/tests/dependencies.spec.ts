import { Dirent } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, readlink, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLimiter, provideDependencies } from '../src/dependencies.ts'
import type { DependencyFiles } from '../src/dependencies.ts'

const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

async function project(files: Record<string, string>): Promise<{ source: string; copy: string }> {
  const root = await mkdtemp(join(tmpdir(), 'ta-dependencies-'))
  roots.push(root)
  const [source, copy] = [join(root, 'project'), join(root, 'copy')]
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(source, path, '..'), { recursive: true })
    await writeFile(join(source, path), text)
  }
  return { source, copy }
}

const options = { limiter: createLimiter(4), share: true, signal: new AbortController().signal }

/** Files whose links fail the way a volume makes them fail, with a record of what was placed. */
function volume(refusal: string | undefined): { files: DependencyFiles; placed: string[] } {
  const placed: string[] = []
  const names = { 'node_modules': ['a', 'b', 'link', 'folder'] } as Record<string, string[]>
  const files: DependencyFiles = {
    readdir: (path) => {
      const key = path.endsWith('node_modules') ? 'node_modules' : ''
      return Promise.resolve((names[key] ?? []).map((name) => {
        const entry = Object.assign(new Dirent(), { name })
        entry.isDirectory = () => false
        entry.isSymbolicLink = () => name === 'link' || name === 'folder'
        return entry
      }))
    },
    mkdir: () => Promise.resolve(),
    link: (_from, to) => {
      placed.push(`link ${name(to)}`)
      return refusal === undefined ? Promise.resolve() : Promise.reject(Object.assign(new Error(refusal), { code: refusal }))
    },
    copyFile: (_from, to) => { placed.push(`copy ${name(to)}`); return Promise.resolve() },
    readlink: path => Promise.resolve(path.endsWith('folder') ? resolve('/project/node_modules/.pnpm/x') : 'a'),
    isDirectory: path => Promise.resolve(!path.endsWith('link')),
    symlink: (target, path, type) => { placed.push(`symlink ${name(path)} -> ${target} ${type ?? ''}`.trim()); return Promise.resolve() },
  }
  return { files, placed }
}

function name(path: string): string {
  return path.split(/[\\/]/).at(-1) as string
}

describe('provideDependencies', () => {
  it('gives the copy its own folders whose files are the installed ones, and no caches', async () => {
    const { source, copy } = await project({
      'node_modules/react/index.js': 'react',
      'node_modules/react/node_modules/deep/index.js': 'deep',
      'node_modules/.vite/deps/x.js': 'cache',
      'node_modules/.cache/y': 'cache',
      'packages/web/node_modules/only/index.js': 'only',
      'packages/web/index.js': 'source',
    })
    expect(await provideDependencies(source, copy, ['packages', 'packages/web'], options)).toBe(2)
    const [from, to] = await Promise.all([source, copy].map(root => stat(join(root, 'node_modules/react/index.js'))))
    expect(to?.ino).toBe(from?.ino)
    expect(await readFile(join(copy, 'node_modules/react/node_modules/deep/index.js'), 'utf8')).toBe('deep')
    expect(await readFile(join(copy, 'packages/web/node_modules/only/index.js'), 'utf8')).toBe('only')
    await writeFile(join(copy, 'node_modules/new'), 'written by a tool')
    for (const absent of [join(copy, 'node_modules/.vite'), join(copy, 'node_modules/.cache'), join(source, 'node_modules/new')]) {
      await expect(lstat(absent)).rejects.toThrow('ENOENT')
    }
  })

  it('copies the files when the app must not reach the installed ones', async () => {
    const { source, copy } = await project({ 'node_modules/react/index.js': 'react' })
    await provideDependencies(source, copy, [], { ...options, share: false })
    await writeFile(join(copy, 'node_modules/react/index.js'), 'changed')
    expect(await readFile(join(source, 'node_modules/react/index.js'), 'utf8')).toBe('react')
  })

  it('keeps links between packages inside the copy', async () => {
    const { source, copy } = await project({ 'node_modules/.pnpm/react/index.js': 'react' })
    const folder = process.platform === 'win32' ? 'junction' : 'dir'
    await symlink(join(source, 'node_modules/.pnpm/react'), join(source, 'node_modules/react'), folder)
    await provideDependencies(source, copy, [], options)
    expect(resolve(copy, 'node_modules', await readlink(join(copy, 'node_modules/react')))).toMatch(/copy[\\/]node_modules[\\/]\.pnpm[\\/]react[\\/]?$/)
    expect(await readFile(join(copy, 'node_modules/react/index.js'), 'utf8')).toBe('react')
  })

  it('has nothing to do in a project without dependencies', async () => {
    const { source, copy } = await project({ 'index.html': 'x' })
    expect(await provideDependencies(source, copy, [], options)).toBe(0)
  })

  it('copies the files a volume refuses to link, and stops asking on another drive', async () => {
    const protectedFiles = volume('EPERM')
    await provideDependencies(resolve('/project'), resolve('/copy'), [], { ...options, limiter: createLimiter(1), files: protectedFiles.files, platform: 'linux' })
    expect(protectedFiles.placed.filter(call => !call.startsWith('symlink'))).toEqual(['link a', 'copy a', 'link b', 'copy b'])
    const otherDrive = volume('EXDEV')
    await provideDependencies(resolve('/project'), resolve('/copy'), [], { ...options, limiter: createLimiter(1), files: otherDrive.files, platform: 'linux' })
    expect(otherDrive.placed.filter(call => !call.startsWith('symlink'))).toEqual(['link a', 'copy a', 'copy b'])
  })

  it('reports a failure that is not about linking', async () => {
    const { files } = volume('ENOSPC')
    await expect(provideDependencies(resolve('/project'), resolve('/copy'), [], { ...options, files })).rejects.toThrow('ENOSPC')
  })

  it('needs no privilege for links on Windows', async () => {
    const { files, placed } = volume(undefined)
    await provideDependencies(resolve('/project'), resolve('/copy'), [], { ...options, files, platform: 'win32' })
    expect(placed).toContain(`symlink folder -> ${resolve('/copy/node_modules/.pnpm/x')} junction`)
    expect(placed).toContain('copy link')
  })

  it('stops when the comparison is called off', async () => {
    const { source, copy } = await project({ 'node_modules/react/index.js': 'react' })
    await expect(provideDependencies(source, copy, [], { ...options, signal: AbortSignal.abort(new Error('called off')) })).rejects.toThrow('called off')
  })
})

describe('createLimiter', () => {
  it('runs a bounded number at once, in order, also after one fails', async () => {
    const limiter = createLimiter(2)
    let active = 0
    let most = 0
    const order: number[] = []
    const run = (index: number): Promise<void> => limiter.run(async () => {
      active += 1
      most = Math.max(most, active)
      order.push(index)
      await vi.waitFor(() => { if (order.length < Math.min(6, index + 1)) throw new Error('waiting') })
      active -= 1
      if (index === 1) throw new Error('one failed')
    })
    const results = await Promise.allSettled([0, 1, 2, 3, 4, 5].map(run))
    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled', 'fulfilled'])
    expect(order).toEqual([0, 1, 2, 3, 4, 5])
    expect(most).toBe(2)
  })
})
