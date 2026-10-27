/**
 * Push-diagnostics fallback for `getDiagnostics`. Servers such as `typescript-language-server` do not
 * implement the pull request `textDocument/diagnostic`; they send `textDocument/publishDiagnostics`
 * notifications after `didOpen`. The collector subscribes before the document is opened, keeps the
 * latest publication for that document, and settles once the server has been silent for the quiet
 * window after at least one publication, or when the total budget ends.
 * @module @eddym06/traceagent-lsp-stdio/push-diagnostics
 */

import type { ConnectionSubscriber, LspConnection } from './connection.ts'
import { publishedDiagnosticsFor } from './translate.ts'

/** Timing of one push-diagnostics collection. */
export interface PushDiagnosticsBudget {
  /** Silence after the latest publication that ends the collection (ms). */
  readonly quietMs: number
  /** Longest total wait from construction, whether or not anything was published (ms). */
  readonly timeoutMs: number
}

/**
 * Collects the diagnostics a server publishes for one opened document. Construct it before sending
 * `didOpen`, await {@link PushedDiagnostics.result}, and always call {@link PushedDiagnostics.dispose}
 * so the timers and the connection subscription cannot outlive the query.
 */
export class PushedDiagnostics {
  /** Settles with the last published diagnostics array, or `[]` when the total budget ended silent. */
  readonly result: Promise<readonly unknown[]>
  private readonly settle = Promise.withResolvers<readonly unknown[]>()
  /** Unset while the constructor runs: a connection that already failed calls `onFailure` from `subscribe`. */
  private unsubscribe: (() => void) | undefined
  private latest: readonly unknown[] | undefined
  private quietTimer: ReturnType<typeof setTimeout> | undefined
  private readonly totalTimer: ReturnType<typeof setTimeout>

  /**
   * @param connection - the server connection whose notifications are observed.
   * @param uri - the URI of the document the query opened.
   * @param budget - quiet window and total wait.
   */
  constructor(connection: LspConnection, private readonly uri: string, private readonly budget: PushDiagnosticsBudget) {
    this.result = this.settle.promise
    // The query may stop awaiting (abort, failed didOpen) before a failure rejects this promise.
    this.result.catch(() => {})
    this.totalTimer = setTimeout(() => { this.finish() }, budget.timeoutMs)
    const subscriber: ConnectionSubscriber = {
      onNotification: (method, params) => { this.onNotification(method, params) },
      onFailure: (error) => { this.fail(error) },
    }
    this.unsubscribe = connection.subscribe(subscriber)
  }

  /** Stop the timers and the subscription; idempotent, and leaves an unsettled `result` pending. */
  dispose(): void {
    clearTimeout(this.totalTimer)
    clearTimeout(this.quietTimer)
    this.unsubscribe?.()
  }

  private onNotification(method: string, params: unknown): void {
    if (method !== 'textDocument/publishDiagnostics') return
    const diagnostics = publishedDiagnosticsFor(params, this.uri)
    if (diagnostics === undefined) return
    this.latest = diagnostics
    clearTimeout(this.quietTimer)
    this.quietTimer = setTimeout(() => { this.finish() }, this.budget.quietMs)
  }

  private finish(): void {
    this.dispose()
    this.settle.resolve(this.latest ?? [])
  }

  private fail(error: Error): void {
    this.dispose()
    this.settle.reject(error)
  }
}
