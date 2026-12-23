/** Wire types of the `envyclockManager` Remote: what Settings shows about stored values. */

import type { EnvyClockEntryInfo, EnvyClockProtection } from '@eddym06/traceagent-envyclock/types'

/** Every stored value as Settings shows it. There is no field a value could travel in. */
export interface EnvyClockListing {
  /** How the vault is protected on this machine. */
  protection: EnvyClockProtection
  /** Stored entries, by name. */
  entries: EnvyClockEntryInfo[]
}

/** Input of `envyclockManager/removeEntry`: the place of one stored value. */
export interface EnvyClockRemoveInput {
  /** Name of the value. */
  name: string
  /** Its visibility. */
  scope: 'workspace' | 'global'
  /** Workspace folder of a `workspace` value. */
  workspace?: string
}

/** Outcome of `envyclockManager/removeEntry`. */
export interface EnvyClockRemoveResult {
  /** Whether a value was deleted; false when it was already gone. */
  removed: boolean
}
