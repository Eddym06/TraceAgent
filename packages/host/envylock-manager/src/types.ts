/** Wire types of the `envylockManager` Remote: what Settings shows about stored values. */

import type { EnvyLockEntryInfo, EnvyLockProtection } from '@eddym06/traceagent-envylock/types'

/** Every stored value as Settings shows it. There is no field a value could travel in. */
export interface EnvyLockListing {
  /** How the vault is protected on this machine. */
  protection: EnvyLockProtection
  /** Stored entries, by name. */
  entries: EnvyLockEntryInfo[]
}

/** Input of `envylockManager/removeEntry`: the place of one stored value. */
export interface EnvyLockRemoveInput {
  /** Name of the value. */
  name: string
  /** Its visibility. */
  scope: 'workspace' | 'global'
  /** Workspace folder of a `workspace` value. */
  workspace?: string
}

/** Outcome of `envylockManager/removeEntry`. */
export interface EnvyLockRemoveResult {
  /** Whether a value was deleted; false when it was already gone. */
  removed: boolean
}
