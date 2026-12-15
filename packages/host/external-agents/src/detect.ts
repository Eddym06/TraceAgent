/**
 * Finding an agent's program and saved sign-in without running anything and without reading credentials.
 * @module @eddym06/traceagent-host-external-agents/detect
 */

import { statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { ExternalAgentEntry } from './catalog.ts'

/** The host facts detection reads. */
export interface DetectionHost {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly home: string
  readonly platform: NodeJS.Platform
  /** Whether a regular file is at `path`. */
  readonly isFile: (path: string) => boolean
}

/** What detection found. */
export interface Detection {
  readonly installed: boolean
  /** Program path; empty for a shipped agent or when not found. */
  readonly path: string
  readonly signedIn: 'yes' | 'unknown'
}

/**
 * Whether a regular file is at `path`.
 * @param path - candidate path.
 * @returns false when nothing readable is there.
 */
export function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    // Missing or unreadable: both mean the program cannot be used from here.
    return false
  }
}

/** Look on `PATH`, then in the agent's own install directories. */
function findProgram(entry: ExternalAgentEntry, host: DetectionHost): string {
  const windows = host.platform === 'win32'
  const extensions = windows ? ['.exe', '.cmd', '.bat'] : ['']
  const localAppData = host.env['LOCALAPPDATA']
  const directories = [
    ...(host.env['PATH'] ?? host.env['Path'] ?? '').split(delimiter).filter(directory => directory !== ''),
    ...windows && localAppData !== undefined ? entry.localAppData.map(directory => join(localAppData, directory)) : [],
  ]
  for (const name of entry.executables) {
    for (const directory of directories) {
      for (const extension of extensions) {
        const candidate = join(directory, `${name}${extension}`)
        if (!host.isFile(candidate)) continue
        if (entry.pathMustContain !== undefined && name !== `${entry.pathMustContain}-agent`
          && !candidate.toLowerCase().includes(entry.pathMustContain)) continue
        return candidate
      }
    }
  }
  return ''
}

/**
 * Detect one agent.
 * @param entry - catalog entry.
 * @param host - environment, home directory, platform, and file probe.
 * @returns whether it can run here and whether a saved sign-in exists.
 */
export function detectAgent(entry: ExternalAgentEntry, host: DetectionHost): Detection {
  const shipped = entry.executables.length === 0
  const path = shipped ? '' : findProgram(entry, host)
  const signedIn = entry.signInFiles.some(file => host.isFile(join(host.home, file))) ? 'yes' : 'unknown'
  return { installed: shipped || path !== '', path, signedIn }
}

/**
 * The command line that starts a found program. A Windows script shim is run through the command
 * interpreter, because it is not an executable image.
 * @param path - program path from {@link detectAgent}.
 * @param args - fixed protocol arguments; they must hold no user text, since `cmd` would interpret it.
 * @param comspec - the command interpreter.
 * @returns the program to spawn and its arguments.
 */
export function launchCommand(path: string, args: readonly string[], comspec: string): { command: string; args: string[] } {
  return /\.(cmd|bat)$/i.test(path)
    ? { command: comspec, args: ['/d', '/c', path, ...args] }
    : { command: path, args: [...args] }
}
