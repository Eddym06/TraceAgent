/** Location of the general Workspace offered to work that has no project folder. */

import { realpathSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { expandHomePath } from '@eddym06/traceagent-home-paths'

/** The configured quick-start directory in the spelling the Workspace registry stores. */
export class QuickStartDirectory {
  /** Canonical path; stable whether or not the directory exists yet. */
  readonly path: string

  /** @param configured - directory from configuration, absolute or below `~`. */
  constructor(configured: string) {
    this.path = canonicalPath(resolve(expandHomePath(configured)))
  }

  /** Create the directory and its missing parents. */
  async ensure(): Promise<void> {
    await mkdir(this.path, { recursive: true })
  }
}

/** Resolve links in the part of a path that exists and keep the missing rest as written. */
function canonicalPath(path: string): string {
  try {
    return realpathSync.native(path)
  } catch (error) {
    const parent = dirname(path)
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === path) throw error
    return join(canonicalPath(parent), basename(path))
  }
}
