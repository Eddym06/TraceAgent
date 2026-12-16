/**
 * Showing a path in the operating system's file manager: a folder opens in it, a file is shown selected inside its
 * folder. This is separate from launching an application on a workspace because a file manager is not a catalog
 * entry, and because Explorer reports a nonzero exit code even when it worked, which the app launcher would read as
 * a failure.
 *
 * @module @eddym06/traceagent-host-open-in-app/reveal
 */

import { spawn } from 'node:child_process'
import { dirname } from 'node:path'

/** What is being shown. */
export type RevealKind = 'file' | 'directory'

/** The process to start for one reveal. */
export interface RevealCommand {
  readonly command: string
  readonly args: readonly string[]
  /** Pass the arguments exactly as written; Explorer's `/select,"path"` needs its own quoting. */
  readonly verbatim: boolean
}

/** The injectable way a reveal is carried out; production spawns the file manager. */
export type Revealer = (target: { readonly path: string; readonly kind: RevealKind }, platform: NodeJS.Platform) => Promise<void>

/**
 * A folder as Explorer's command line wants it. A trailing backslash inside quotes escapes the closing quote
 * (`"C:\a b\"`), which makes Explorer give up and open Documents instead, so the separator is dropped; a drive
 * root keeps its backslash and, having no spaces, goes unquoted.
 */
function explorerFolderArgument(path: string): string {
  if (/^[A-Za-z]:[\\/]*$/u.test(path)) return `${path.slice(0, 2)}\\`
  return `"${path.replace(/[\\/]+$/u, '')}"`
}

/**
 * The file-manager command for a path on a platform.
 * @param path - an absolute path that exists.
 * @param kind - whether it is a file or a directory.
 * @param platform - the host platform.
 * @returns the command, or `undefined` when the path cannot be passed safely (a Windows path with a quote).
 */
export function revealCommand(path: string, kind: RevealKind, platform: NodeJS.Platform): RevealCommand | undefined {
  if (platform === 'win32') {
    // A quote cannot occur in a real Windows path, and one here would break out of Explorer's quoting.
    if (path.includes('"')) return undefined
    return kind === 'file'
      ? { command: 'explorer.exe', args: [`/select,"${path}"`], verbatim: true }
      : { command: 'explorer.exe', args: [explorerFolderArgument(path)], verbatim: true }
  }
  if (platform === 'darwin') {
    return { command: 'open', args: kind === 'file' ? ['-R', path] : [path], verbatim: false }
  }
  return { command: 'xdg-open', args: [kind === 'file' ? dirname(path) : path], verbatim: false }
}

/**
 * Start the file manager detached; resolves once the process exists, rejects if it cannot start.
 * @param target - path to reveal.
 * @param platform - platform whose conventions apply.
 */
export const revealInFileManager: Revealer = (target, platform) => {
  const plan = revealCommand(target.path, target.kind, platform)
  if (plan === undefined) return Promise.reject(new Error('path cannot be shown'))
  return new Promise((resolve, reject) => {
    const child = spawn(plan.command, [...plan.args], {
      detached: true,
      stdio: 'ignore',
      windowsVerbatimArguments: plan.verbatim,
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}
