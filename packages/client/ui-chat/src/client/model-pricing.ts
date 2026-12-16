/** Host-backed price table for per-Turn cost estimates. */

import { createSnapshotStore, type SnapshotStore } from '@eddym06/traceagent-client-store'
import type { SettingsScope } from '@eddym06/traceagent-client-ui-settings/client'
import { MODEL_PRICING_FIELD, type ChatSettings, type ModelPrice } from '../chat-settings.ts'

/** Live price table; stays empty until the Host section carries one, so no cost is estimated by default. */
export class ModelPricingPolicy {
  /** Prices per model, keyed by model id. */
  readonly table: SnapshotStore<Readonly<Record<string, ModelPrice>>> = createSnapshotStore({})

  /**
   * @param host - durable Chat settings scope.
   */
  constructor(private readonly host: SettingsScope<ChatSettings>) {
    host.subscribe(() => { this.adopt() })
    this.adopt()
  }

  /**
   * Publish and persist an updated per-model price table.
   * @param pricing - USD per million tokens keyed `provider/model`.
   */
  setTable(pricing: Readonly<Record<string, ModelPrice>>): void {
    if (this.table.getSnapshot() === pricing) return
    this.table.set(pricing)
    void this.host.set(MODEL_PRICING_FIELD, pricing)
  }

  /** Adopt the latest accepted Host section without writing it back. */
  private adopt(): void {
    const section = this.host.getSnapshot().value
    if (section === undefined || this.table.getSnapshot() === section.modelPricing) return
    this.table.set(section.modelPricing)
  }
}
