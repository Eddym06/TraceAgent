/**
 * Remote service behind the EnvyClock settings section: it describes the stored
 * values and deletes one. It never returns a value, and it cannot store one:
 * values enter the vault only through the form an agent asks for.
 * @module @eddym06/traceagent-host-envyclock-manager
 */

import type { Context } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-envyclock'
import { Remote, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import type { EnvyClockListing, EnvyClockRemoveInput, EnvyClockRemoveResult } from './types.ts'

export type * from './types.ts'

/** Remote-only service over `ctx.envyclock` for the Settings UI. */
export class EnvyClockManagerGateway extends TypertRemoteService {
  static inject = ['envyclock']

  constructor(ctx: Context) {
    super(ctx, 'envyclockManager')
  }

  /**
   * Describe every stored value.
   * @returns the entries without their values, and how the vault is protected.
   */
  @Remote('listEntries')
  async listEntries(): Promise<EnvyClockListing> {
    return { protection: this.ctx.envyclock.protection, entries: await this.ctx.envyclock.listAll() }
  }

  /**
   * Delete one stored value and drop it from the agent's memory note.
   * @param input - the place of the value.
   * @returns whether it existed.
   */
  @Remote('removeEntry')
  async removeEntry(input: EnvyClockRemoveInput): Promise<EnvyClockRemoveResult> {
    return { removed: await this.ctx.envyclock.remove(input) }
  }
}

export default EnvyClockManagerGateway
