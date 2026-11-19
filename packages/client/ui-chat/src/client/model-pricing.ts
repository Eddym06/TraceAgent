/** Host-backed price table for per-Turn cost estimates. */

import { createSnapshotStore, type SnapshotStore } from '@eddym06/traceagent-client-store'
import type { SettingsScope } from '@eddym06/traceagent-client-ui-settings/client'
import type { ChatSettings, ModelPrice } from '../chat-settings.ts'

/** Live price table; stays empty until the Host section carries one, so no cost is estimated by default. */
export class ModelPricingPolicy {
  readonly table: SnapshotStore<Readonly<Record<string, ModelPrice>>> = createSnapshotStore({})

  /**
   * @param host - durable Chat settings scope.
   */
  constructor(host: SettingsScope<ChatSettings>) {
    const adopt = (): void => {
      const section = host.getSnapshot().value
      if (section !== undefined && this.table.getSnapshot() !== section.modelPricing) this.table.set(section.modelPricing)
    }
    host.subscribe(adopt)
    adopt()
  }
}
