/** Run the installer and the installed program. */

import { spawn } from 'node:child_process'
import { scrubbedParentEnv } from '@eddym06/traceagent-subprocess'

/** Result of a program that ended. */
export interface ProgramResult {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

/** Longest error text kept from a program. */
const OUTPUT_LIMIT = 4000

/**
 * Run a program to its end, without a window and without the secrets of this process.
 * @param command - executable path.
 * @param args - arguments, passed as they are.
 * @returns its exit code and output.
 * @throws when the system does not start it.
 */
export function runProgram(command: string, args: readonly string[]): Promise<ProgramResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: scrubbedParentEnv() })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout = (stdout + chunk.toString('utf8')).slice(-OUTPUT_LIMIT) })
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-OUTPUT_LIMIT) })
    child.on('error', reject)
    child.on('close', (code) => { resolve({ code, stdout, stderr }) })
  })
}

/**
 * Start a program that stays open after this process ends, as one the user opened.
 * @param command - executable path.
 * @param args - arguments, passed as they are.
 * @param env - variables added to its environment.
 * @returns completion once the system has started it.
 * @throws when the system does not start it.
 */
export function launchProgram(command: string, args: readonly string[], env: Readonly<Record<string, string>>): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'ignore', detached: true, env: { ...scrubbedParentEnv(), ...env } })
    child.on('error', reject)
    child.on('spawn', () => {
      child.unref()
      resolve()
    })
  })
}
