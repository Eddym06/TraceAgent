/**
 * Remote service behind the EnvyLock settings section: it describes the stored
 * values and deletes one. It never returns a value, and it cannot store one:
 * values enter the vault through the form an agent asks for, or with a connector.
 * @module @eddym06/traceagent-host-envylock-manager
 */

import type { Context } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-envylock'
import { Remote, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import type { EnvyLockListing, EnvyLockRemoveInput, EnvyLockRemoveResult } from './types.ts'

export type * from './types.ts'

/** Remote-only service over `ctx.envylock` for the Settings UI. */
export class EnvyLockManagerGateway extends TypertRemoteService {
  static inject = ['envylock']

  constructor(ctx: Context) {
    super(ctx, 'envylockManager')
  }

  /**
   * Describe every stored value.
   * @returns the entries without their values, and how the vault is protected.
   */
  @Remote('listEntries')
  async listEntries(): Promise<EnvyLockListing> {
    return { protection: this.ctx.envylock.protection, entries: await this.ctx.envylock.listAll() }
  }

  /**
   * Delete one stored value and drop it from the agent's memory note.
   * @param input - the place of the value.
   * @returns whether it existed.
   */
  @Remote('removeEntry')
  async removeEntry(input: EnvyLockRemoveInput): Promise<EnvyLockRemoveResult> {
    return { removed: await this.ctx.envylock.remove(input) }
  }
}

export default EnvyLockManagerGateway
