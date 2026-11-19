import { useSyncExternalStore } from 'react'
import { createSnapshotStore, type SnapshotStore } from '@eddym06/traceagent-client-store'
import type { ModelPrice } from '../../chat-settings.ts'

/** Price table of the Chat settings section; empty until a table is configured, which hides every cost line. */
const EMPTY: Readonly<Record<string, ModelPrice>> = Object.freeze({})

/** The live price table read by the Turn usage dialog. Written only by {@link bindModelPricing}. */
const pricing: SnapshotStore<Readonly<Record<string, ModelPrice>>> = createSnapshotStore(EMPTY)

/**
 * Point the usage dialog at one settings-backed price source.
 * @param source - the store that mirrors the durable price table.
 * @returns a disposer that clears the table, for the plugin effect.
 */
export function bindModelPricing(source: SnapshotStore<Readonly<Record<string, ModelPrice>>>): () => void {
  const adopt = (): void => { pricing.set(source.getSnapshot()) }
  adopt()
  const unsubscribe = source.subscribe(adopt)
  return () => {
    unsubscribe()
    pricing.set(EMPTY)
  }
}

const subscribe = (listener: () => void): (() => void) => pricing.subscribe(listener)
const getSnapshot = (): Readonly<Record<string, ModelPrice>> => pricing.getSnapshot()

/**
 * Read the live price table.
 * @returns USD-per-million-token prices keyed `provider/model`.
 */
export function useModelPricing(): Readonly<Record<string, ModelPrice>> {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
