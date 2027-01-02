/** Wire types of the `extensionManager` Remote: programs with their own screen that the agent works with. */

/** Identity of an extension this version knows. */
export type ExtensionId = 'agent3d'

/** What the Host is doing with one extension. */
export type ExtensionPhase = 'downloading' | 'verifying' | 'installing' | 'opening' | 'uninstalling'

/** Work in progress on one extension. */
export interface ExtensionActivity {
  /** Current step. */
  phase: ExtensionPhase
  /** Whole percentage of the download; 0 in the other phases. */
  percent: number
}

/**
 * Why the last action did not finish; the Client owns the sentence of each one.
 *
 * - `unsupported`: there is no installer for this operating system.
 * - `unpublished`: the program has no published installer yet.
 * - `lookup`: the published versions could not be read.
 * - `download`: the download stopped before the end.
 * - `checksum`: the downloaded file is not the published one; it was deleted without running it.
 * - `installer`: the installer refused or the system did not let it run.
 * - `missing`: the program is neither installed nor open.
 * - `port`: another program answers where this one is expected.
 * - `start`: the program did not answer in time.
 * - `unsaved`: the open project has changes that would be lost.
 * - `uninstall`: the program could not be removed.
 * - `cancelled`: the user stopped it.
 */
export type ExtensionProblemCode =
  | 'unsupported' | 'unpublished' | 'lookup' | 'download' | 'checksum' | 'installer' | 'missing'
  | 'port' | 'start' | 'unsaved' | 'uninstall' | 'cancelled'

/** A failure with the detail a program or the system gave. */
export interface ExtensionProblem {
  /** What went wrong. */
  code: ExtensionProblemCode
  /** Technical reason; empty when there is none worth showing. */
  detail: string
}

/** The installer the Install action would use. */
export interface ExtensionInstaller {
  /**
   * - `ready`: an installer can be used.
   * - `unpublished`: nothing is published yet.
   * - `unsupported`: this operating system has none.
   * - `unknown`: the published versions could not be read, or have not been asked for yet.
   */
  state: 'ready' | 'unpublished' | 'unsupported' | 'unknown'
  /** Its version; empty unless `ready`. */
  version: string
  /** Size of the download in bytes; 0 unless `ready`. */
  bytes: number
}

/** One extension as the page shows it. */
export interface ExtensionView {
  /** Which extension. */
  id: ExtensionId
  /** Whether its installer put it on this computer; a copy run from source is not installed. */
  installed: boolean
  /** Installed version; empty when unknown or not installed. */
  version: string
  /** Whether it is open and answering. */
  running: boolean
  /** Whether the user lets the agent use it. */
  enabled: boolean
  /** Its tools registered for the agent; 0 while not connected. */
  toolCount: number
  /** Address of its screen on this computer; empty while closed. */
  address: string
  /** Name of the project open in it; empty while closed or unknown. */
  project: string
  /** What Install would use. */
  installer: ExtensionInstaller
  /** Work in progress, or null. */
  activity: ExtensionActivity | null
  /** Why the last action did not finish, or null. */
  problem: ExtensionProblem | null
}

/** Names one extension. */
export interface ExtensionInput {
  /** Which extension. */
  id: ExtensionId
}

/**
 * Words of the question the user gets when the program asks for their
 * agreement, in the language of the page that connected it.
 */
export interface ExtensionQuestionCopy {
  /** Heading of the question. */
  header: string
  /** Answer that allows the action. */
  allow: string
  /** Answer that refuses it. */
  refuse: string
}

/** Input of the actions that let the agent use an extension. */
export interface ExtensionConnectInput extends ExtensionInput {
  /** Words of its questions. */
  copy: ExtensionQuestionCopy
}
