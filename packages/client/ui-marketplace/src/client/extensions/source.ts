/** The extensions as the Host last described them, shared by the page, the workbench tab, and the tool rows. */

import type { ExtensionView } from '@eddym06/traceagent-api-remotes/client'
import type { HostObservable } from '@eddym06/traceagent-client-ui-slots'

/** What is known about the extensions. */
export interface ExtensionsState {
  /** Agent3D; undefined until the first answer. */
  readonly agent3d: ExtensionView | undefined
  /** Whether the last question to the Host failed. */
  readonly failed: boolean
}

/** Time between two questions while an action is in progress. */
const BUSY_MS = 700
/** Time between two questions otherwise. */
const IDLE_MS = 4000

/** The shared state, read while something on screen uses it. */
export class ExtensionsSource implements HostObservable<ExtensionsState> {
  private state: ExtensionsState = { agent3d: undefined, failed: false }
  private readonly listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  /** Counts the answers of actions, so that an older answer to a question does not replace them. */
  private version = 0

  /** @param list - asks the Host for every extension. */
  constructor(private readonly list: () => Promise<ExtensionView[]>) {}

  /** @returns the last known state. */
  readonly getSnapshot = (): ExtensionsState => this.state

  /**
   * Follow the state; the Host is asked while there is at least one listener.
   * @param listener - called after each change.
   * @returns the disposer.
   */
  readonly subscribe = (listener: () => void): () => void => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) void this.refresh()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) clearTimeout(this.timer)
    }
  }

  /**
   * Run an action and show the state it answers with.
   * @param action - the Remote call.
   * @returns completion once the answer is shown; rejects when the Host refuses.
   */
  async run(action: () => Promise<ExtensionView>): Promise<void> {
    this.publish({ agent3d: await action(), failed: false })
    this.version++
    this.schedule()
  }

  /** Ask the Host, and again after a while. */
  private async refresh(): Promise<void> {
    const { version } = this
    try {
      const [agent3d] = await this.list()
      if (version === this.version) this.publish({ agent3d, failed: false })
    } catch {
      // The question is the only failure here; the page says so and keeps the last facts.
      this.publish({ ...this.state, failed: true })
    }
    this.schedule()
  }

  private schedule(): void {
    clearTimeout(this.timer)
    if (this.listeners.size === 0) return
    this.timer = setTimeout(() => { void this.refresh() }, (this.state.agent3d?.activity ?? null) === null ? IDLE_MS : BUSY_MS)
  }

  private publish(next: ExtensionsState): void {
    this.state = next
    for (const listener of this.listeners) listener()
  }
}
