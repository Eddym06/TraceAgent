/** Shared benchmark lookup for every advertised model, owned once per Client. */

import type {
  BenchmarkModelRef, BenchmarkSnapshot, ModelProviderGroup, RemoteResult,
} from '@eddym06/traceagent-api-remotes/client'
import { createSnapshotStore, type SnapshotStore } from '@eddym06/traceagent-client-store'

/** Observable lifecycle of the benchmark lookup. */
export interface BenchmarkState {
  value: BenchmarkSnapshot | null
  status: 'idle' | 'loading' | 'ready' | 'error'
  error: string | null
}

/** The two Host calls the directory makes. */
export interface BenchmarkWire {
  lookup: (models: readonly BenchmarkModelRef[], refresh: boolean) => Promise<RemoteResult<BenchmarkSnapshot>>
  /** Store a credential value; absent when no credential namespace is mounted. */
  setCredential?: (ref: string, value: string) => Promise<RemoteResult<unknown>>
}

/** Loads benchmark profiles for the models the catalog currently advertises. */
export class BenchmarkDirectory {
  /** Current lookup answer and lifecycle. */
  readonly store: SnapshotStore<BenchmarkState> = createSnapshotStore<BenchmarkState>({ value: null, status: 'idle', error: null })

  private generation = 0

  /** @param wire - Host calls. */
  constructor(private readonly wire: BenchmarkWire) {}

  /**
   * Link the advertised models; the latest call wins.
   * @param groups - provider groups of the model catalog.
   * @param refresh - ask the Host to read the upstream catalogs again.
   */
  async load(groups: readonly ModelProviderGroup[], refresh: boolean): Promise<void> {
    const generation = ++this.generation
    this.store.update((state) => { state.status = 'loading'; state.error = null })
    const models = groups.flatMap(group => group.models.map(model => ({ provider: group.id, model: model.id, name: model.name })))
    try {
      const result = await this.wire.lookup(models, refresh)
      if (generation !== this.generation) return
      if (result.ok) this.store.set({ value: result.value, status: 'ready', error: null })
      else this.fail(`${result.error.code}: ${result.error.message}`)
    } catch (error) {
      if (generation === this.generation) this.fail(error instanceof Error ? error.message : String(error))
    }
  }

  /**
   * Store the Artificial Analysis key through the credential seam and reload.
   * @param value - the key the user typed.
   * @param groups - provider groups to link afterwards.
   * @returns whether the Host accepted the key.
   */
  async saveKey(value: string, groups: readonly ModelProviderGroup[]): Promise<boolean> {
    const ref = this.store.getSnapshot().value?.credentialRef
    if (ref === undefined || this.wire.setCredential === undefined) return false
    const result = await this.wire.setCredential(ref, value)
    if (!result.ok) {
      this.fail(`${result.error.code}: ${result.error.message}`)
      return false
    }
    await this.load(groups, true)
    return true
  }

  private fail(message: string): void {
    this.store.update((state) => { state.status = 'error'; state.error = message })
  }
}
