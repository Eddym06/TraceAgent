/** Test seams for the operating system and the publisher; production keeps these values. */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { RELEASES } from './agent3d.ts'
import { launchProgram, runProgram } from './programs.ts'
import type { ReleaseSource } from './release.ts'

/** What the extension manager asks of the computer and the network. */
export interface ExtensionInternals {
  platform: NodeJS.Platform
  /** Folder in which the installer puts the program when nobody chooses another. */
  defaultDirectory: () => string
  releases: ReleaseSource
  run: typeof runProgram
  launch: typeof launchProgram
}

/** Injectable before the plugin activates. */
export const internals: ExtensionInternals = {
  platform: process.platform,
  defaultDirectory: () => join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'Agent3D'),
  releases: RELEASES,
  run: runProgram,
  launch: launchProgram,
}
