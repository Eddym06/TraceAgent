/**
 * Facts about Agent3D: where its installer is published, how that installer and
 * the program it leaves behind are run, and how the open program is recognized.
 * They follow `scripts/instalador/Agent3D.cs` and `README.md` of its repository.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ConfigInput } from '@eddym06/traceagent-mcp-client'
import type { ExtensionQuestionCopy } from './types.ts'

/** Name of its tools: `mcp__agent3d__<tool>`. */
export const SERVER_NAME = 'agent3d'

/** Where its versions are published. */
export const RELEASES = {
  /** Latest version that is neither a draft nor a preview. */
  latest: 'https://api.github.com/repos/Eddym06/Agent3D/releases/latest',
  /** Every installer's address starts like this. */
  downloads: 'https://github.com/Eddym06/Agent3D/releases/download/',
  /** Name of the installer, with its version. */
  asset: /^Agent3D-Instalar-(\d+(?:\.\d+)+)\.exe$/,
} as const

/** File its installer leaves in the folder it owns; the first line names the version. */
const MARK = 'agent3d-instalado.txt'
/** The program. */
const EXECUTABLE = 'Agent3D.exe'

/** Installs for the current user, in the default folder, without windows. */
export const INSTALL_ARGS = ['/silencioso'] as const
/** Removes the program and its shortcuts without windows; projects live elsewhere and stay. */
export const UNINSTALL_ARGS = ['/desinstalar', '/silencioso'] as const
/** Starts it without opening a browser window. */
export const OPEN_ARGS = ['/sin-navegador'] as const
/** Variable with the first port it tries; it moves up when that one is taken. */
export const PORT_VARIABLE = 'AGENT3D_PORT'
/** Ports after the first one in which an Agent3D that had to move is looked for. */
export const PORT_SPAN = 10
/** Registry key its installer writes for the current user. */
export const UNINSTALL_KEY = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Agent3D`

/** When the model should turn it on. */
export const DESCRIPTION = 'Agent3D, a 3D workbench the user sees beside the chat. Use it to design parts, enclosures, brackets, and mechanisms with real dimensions; to open STEP, STL, 3MF, KiCad boards, or .a3d files; and to assemble, move, measure, and check them for strength, collisions, and risks, or prepare them for 3D printing. Turning it on opens the program if it is closed. Not for 3D graphics of a web page or a game.'

/** What the model reads when it turns the tools on, after the program's own instructions. */
export const USAGE = [
  'The user sees the same project beside this chat while you work; say what you are doing in plain words.',
  'Use these tools and not the program\'s HTTP addresses. An action that needs the user\'s agreement asks the user by itself when you call it: call it directly, and accept a refusal.',
].join(' ')

/** One installed copy. */
export interface InstalledCopy {
  /** Folder the installer owns. */
  readonly directory: string
  /** The program to run. */
  readonly executable: string
  /** Its version; empty when the mark does not say it. */
  readonly version: string
  /** Folder whose `skill` directory teaches a model to use it. */
  readonly guides: string
}

/**
 * Read one folder as an installed copy.
 * @param directory - candidate folder.
 * @returns the copy, or undefined when the installer did not create that folder.
 */
export async function readInstalled(directory: string): Promise<InstalledCopy | undefined> {
  let mark: string
  try {
    mark = await readFile(join(directory, MARK), 'utf8')
  } catch {
    // No mark that can be read: nothing here belongs to the installer.
    return undefined
  }
  return {
    directory,
    executable: join(directory, EXECUTABLE),
    version: /^\uFEFF?Agent3D ([\w.-]+)/.exec(mark)?.[1] ?? '',
    guides: join(directory, 'app'),
  }
}

/** What answers on one port. */
export type PortAnswer =
  /** Agent3D. */
  | 'program'
  /** Something else. */
  | 'other'
  /** Nothing listens there. */
  | 'closed'
  /** A listener that gives no answer in time, as Agent3D does during a long calculation. */
  | 'silent'

/**
 * Address of the program's screen.
 * @param port - port it answers on.
 * @returns the address, with its final slash.
 */
export function addressOf(port: number): string {
  return `http://127.0.0.1:${String(port)}/`
}

/** The reason code under a failed `fetch`. */
function failureCode(error: unknown): unknown {
  const cause = (error as { cause?: { code?: unknown; errors?: readonly { code?: unknown }[] } }).cause
  return cause?.code ?? cause?.errors?.[0]?.code
}

/**
 * Tell what answers on a port of this computer.
 * @param port - port to ask.
 * @param timeoutMs - how long to wait for the answer.
 * @returns what is there.
 */
export async function askPort(port: number, timeoutMs: number): Promise<PortAnswer> {
  let response: Response
  try {
    response = await fetch(`${addressOf(port)}api/health`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' })
  } catch (error) {
    return failureCode(error) === 'ECONNREFUSED' ? 'closed' : (error as Error).name === 'TimeoutError' ? 'silent' : 'other'
  }
  try {
    const health = await response.json() as Record<string, unknown> | null
    return typeof health?.version === 'string' && typeof health.plugin_errors === 'object' && typeof health.clients === 'number' ? 'program' : 'other'
  } catch {
    // Not JSON, so not Agent3D.
    return 'other'
  }
}

/**
 * Ask the open program about its project.
 * @param address - address of its screen.
 * @param timeoutMs - how long to wait for the answer.
 * @returns the project's name, and whether changes would be lost if the program closed now.
 */
export async function readProject(address: string, timeoutMs: number): Promise<{ name: string; unsaved: boolean }> {
  const response = await fetch(`${address}api/state`, { signal: AbortSignal.timeout(timeoutMs) })
  const { dirty, document } = await response.json() as { dirty?: unknown; document?: { name?: unknown } }
  return { name: typeof document?.name === 'string' ? document.name : '', unsaved: dirty === true }
}

/**
 * MCP connection to an open Agent3D.
 * @param address - address of its screen.
 * @param copy - words of its questions.
 * @returns the configuration of `@eddym06/traceagent-mcp-client`.
 */
export function connectionConfig(address: string, copy: ExtensionQuestionCopy): ConfigInput {
  return {
    transport: 'streamable-http',
    serverName: SERVER_NAME,
    url: `${address}mcp/`,
    // It answers a long calculation with a job after 45 s; exports and renders can take longer.
    toolCallTimeoutMs: 180_000,
    confirmation: { argument: 'confirmed', errorCode: 'confirmation_required', ...copy },
  }
}
