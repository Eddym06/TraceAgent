/**
 * Gives a copy of a project its installed dependencies. Every copied `node_modules` is a real folder tree whose
 * files are hard links, the way pnpm installs packages: bundlers that refuse a linked folder accept it, and what a
 * tool writes next to the packages (`.vite`, `.cache`) stays in the copy.
 */

import { constants } from 'node:fs'
import type { Dirent } from 'node:fs'
import { copyFile, link, mkdir, readdir, readlink, stat, symlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

/** Runs a bounded number of filesystem calls at a time. */
export interface IoLimiter {
  run<T>(task: () => Promise<T>): Promise<T>
}

/** Filesystem calls the copy makes. */
export interface DependencyFiles {
  readdir(path: string): Promise<Dirent[]>
  mkdir(path: string): Promise<unknown>
  link(from: string, to: string): Promise<void>
  copyFile(from: string, to: string): Promise<void>
  readlink(path: string): Promise<string>
  isDirectory(path: string): Promise<boolean>
  symlink(target: string, path: string, type?: 'junction'): Promise<void>
}

const HOST_FILES: DependencyFiles = {
  readdir: path => readdir(path, { withFileTypes: true }),
  mkdir: path => mkdir(path, { recursive: true }),
  link,
  // A copy-on-write clone where the volume has them, and an ordinary copy elsewhere.
  copyFile: (from, to) => copyFile(from, to, constants.COPYFILE_FICLONE),
  readlink,
  isDirectory: async path => (await stat(path)).isDirectory(),
  symlink,
}

/** How a copy gets its dependencies. */
export interface DependencyOptions {
  readonly limiter: IoLimiter
  /** Hard-link files. Off, every file is copied, so nothing the app writes reaches the project's own. */
  readonly share: boolean
  readonly signal: AbortSignal
  readonly platform?: NodeJS.Platform
  readonly files?: DependencyFiles
}

/** Folders directly in `node_modules` that hold a tool's cache. */
const CACHES: ReadonlySet<string> = new Set(['.cache', '.vite', '.vite-temp'])

/** Link failures that mean this volume or file cannot be linked, not that the work is wrong. */
const UNLINKABLE: ReadonlySet<unknown> = new Set(['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP', 'EMLINK', 'ENOSYS'])

/**
 * A limiter that runs a fixed number of tasks at once.
 * @param size - most tasks at once.
 * @returns the limiter.
 */
export function createLimiter(size: number): IoLimiter {
  // Read through an index: shifting a queue of a hundred thousand files would copy it every time.
  let waiting: (() => void)[] = []
  let head = 0
  let free = size
  return {
    async run(task) {
      if (free > 0) free -= 1
      else await new Promise<void>((next) => { waiting.push(next) })
      try {
        return await task()
      } finally {
        const next = waiting[head]
        head += 1
        if (next === undefined) {
          waiting = []
          head = 0
          free += 1
        } else {
          next()
        }
      }
    },
  }
}

/**
 * Reproduce every `node_modules` of a project inside a copy of it.
 * @param source - project folder.
 * @param destination - folder of the copy.
 * @param directories - folders of the project that were copied, relative and with forward slashes; the root is implied.
 * @param options - sharing, pace, and cancellation.
 * @returns how many `node_modules` folders the copy got.
 */
export async function provideDependencies(
  source: string, destination: string, directories: readonly string[], options: DependencyOptions,
): Promise<number> {
  const { limiter, signal, platform = process.platform, files = HOST_FILES } = options
  let sharing = options.share

  const placeFile = async (from: string, to: string): Promise<void> => {
    if (sharing) {
      try {
        await files.link(from, to)
        return
      } catch (error) {
        if (!UNLINKABLE.has((error as NodeJS.ErrnoException).code)) throw error
        // Another drive refuses every link, so the rest is copied without asking again.
        if ((error as NodeJS.ErrnoException).code === 'EXDEV') sharing = false
      }
    }
    await files.copyFile(from, to)
  }

  const placeLink = async (from: string, to: string): Promise<void> => {
    const target = await files.readlink(from)
    const inside = isAbsolute(target) ? relative(source, target) : undefined
    // An absolute link into the project, as pnpm makes on Windows, must lead into the copy.
    const placed = inside === undefined || isAbsolute(inside) || inside.startsWith('..') ? target : join(destination, inside)
    if (platform !== 'win32') await files.symlink(placed, to)
    // Windows lets anyone make a junction; a file link would need a privilege.
    else if (await files.isDirectory(from)) await files.symlink(resolve(dirname(to), placed), to, 'junction')
    else await files.copyFile(from, to)
  }

  const reproduce = async (from: string, to: string, top: boolean): Promise<void> => {
    signal.throwIfAborted()
    const entries = await limiter.run(async () => {
      await files.mkdir(to)
      return await files.readdir(from)
    })
    await Promise.all(entries.map(async (entry) => {
      if (top && CACHES.has(entry.name)) return
      const [origin, place] = [join(from, entry.name), join(to, entry.name)]
      if (entry.isDirectory()) await reproduce(origin, place, false)
      else await limiter.run(() => entry.isSymbolicLink() ? placeLink(origin, place) : placeFile(origin, place))
    }))
  }

  const provided = await Promise.all(['', ...directories].map(async (directory) => {
    const from = join(source, directory, 'node_modules')
    const present = await limiter.run(() => files.isDirectory(from).catch(() => false))
    if (present) await reproduce(from, join(destination, directory, 'node_modules'), true)
    return present
  }))
  return provided.filter(Boolean).length
}
