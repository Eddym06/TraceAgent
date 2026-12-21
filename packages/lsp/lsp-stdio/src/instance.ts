/**
 * One language-server instance: a connection plus the initialize handshake, the serialized abortable
 * query queue, the transient `didOpen`→request→`didClose` lifecycle, and bounded teardown. One
 * instance owns one `(provider id, canonical workspace)` process. Queries serialize through a single
 * queue so a cancellation that fails to stop the server can terminate it without killing unrelated
 * work; distinct instances run in parallel.
 * @module @eddym06/traceagent-lsp-stdio/instance
 */

import { LspError, isPositionalOperation } from '@eddym06/traceagent-lsp'
import type {
  LspOperation,
  LspPosition,
  LspProviderQuery,
  LspQueryResult,
} from '@eddym06/traceagent-lsp'
import { deadline } from '@eddym06/traceagent-timeout'
import { abortable, abortError } from './abort.ts'
import { LspConnection } from './connection.ts'
import type { ConnectionSpawner, ConnectionSpec, ConnectionWriter } from './connection.ts'
import type { HostSource } from './host.ts'
import { PushedDiagnostics } from './push-diagnostics.ts'
import type { WireInitializeResult, WireServerCapabilities } from './protocol.ts'
import {
  diagnosticsOnLine,
  negotiatePositionEncoding,
  normalizeCodeActions,
  normalizeDiagnostics,
  normalizeDocumentSymbols,
  normalizeHover,
  normalizeLocations,
  normalizeWorkspaceEdit,
  normalizeWorkspaceSymbols,
  requestMethod,
  supportsCodeActionResolve,
  supportsOperation,
  supportsTransientOpen,
  usesPushDiagnostics,
} from './translate.ts'

/**
 * Read the cursor a positional request must carry.
 * @param position - the request's position, present for the positional operations.
 * @param operation - the operation being sent, named in the diagnostic.
 * @returns the cursor.
 * @throws {LspError} when a positional operation arrived without one.
 */
function requirePosition(position: LspPosition | undefined, operation: LspOperation): LspPosition {
  if (position === undefined) {
    throw new LspError(`${operation} requires a position`, 'LSP_INVALID_QUERY')
  }
  return position
}

/**
 * Read the non-empty text an operation must carry (a rename's new name, a symbol search's query).
 * @param value - the request field.
 * @param operation - the operation, for the error message.
 * @param what - what the field is, for the error message.
 * @returns the text.
 * @throws {LspError} `LSP_INVALID_QUERY` when the field is absent or blank.
 */
function requireText(value: string | undefined, operation: LspOperation, what: string): string {
  if (value === undefined || value.trim().length === 0) {
    throw new LspError(`${operation} requires ${what}`, 'LSP_INVALID_QUERY')
  }
  return value
}

/** Everything an instance needs beyond the connection spec. */
export interface InstanceSpec extends ConnectionSpec {
  /** Canonical workspace file URI supplied by the filesystem provider. */
  readonly workspaceUri: string
  /** Static `initialize` options forwarded to the server. */
  readonly initializationOptions: unknown
  /** Graceful `shutdown`/`exit` budget before escalation (ms). */
  readonly shutdownTimeoutMs: number
  /** Push-diagnostics fallback: silence after the latest publication that ends the wait (ms). */
  readonly pushDiagnosticsQuietMs: number
  /** Push-diagnostics fallback: longest total wait for a publication (ms). */
  readonly pushDiagnosticsTimeoutMs: number
}

/**
 * A single initialized server process. Not exported as a provider — the provider single-flights and
 * pools these. `query()` serializes; `dispose()` rejects queued work and tears the process down.
 */
export class LspInstance {
  private readonly connection: LspConnection
  private capabilities: WireServerCapabilities | undefined
  /** The serialization tail: each query awaits the prior one, so lifecycles never interleave. */
  private queue: Promise<unknown> = Promise.resolve()
  private disposed = false
  /** The one teardown transaction shared by abort, failure, and explicit disposal. */
  private teardownPromise: Promise<void> | undefined
  /** Set once the process closes, so the pool can synchronously skip a dead instance. */
  private processClosed = false
  /** Populated once `initialize` succeeds; a failed handshake rejects every query. */
  private readonly ready: Promise<void>

  /**
   * @param spec - the launch, initialize, and teardown parameters.
   * @param spawner - the subprocess seam's spawn function.
   * @param writer - optional connection writer used by transport conformance tests.
   */
  constructor(private readonly spec: InstanceSpec, spawner: ConnectionSpawner, writer?: ConnectionWriter) {
    this.connection = new LspConnection(spec, spawner, (method, params) => this.answerServerRequest(method, params), writer)
    this.ready = this.initialize()
    // A handshake rejection must not surface as an unhandled rejection before the first query awaits
    // it; queries attach the real handler.
    this.ready.catch(() => {})
    void this.connection.closed.then(() => { this.processClosed = true })
  }

  /** Synchronous liveness check: true once the process has closed or the instance was disposed. */
  get dead(): boolean {
    return this.processClosed || this.disposed || this.connection.failed
  }

  /**
   * Test whether a caught query error came from this instance's transport.
   * @param error - error caught by the provider.
   * @returns `true` only for the connection's retained fatal transport cause.
   */
  isTransportFailure(error: unknown): boolean {
    return this.connection.failedWith(error)
  }

  /**
   * Run one query through the serialized queue.
   * @param request - the resolved provider query.
   * @param source - the pre-validated, already-read host source (the provider reads before spawning).
   * @param signal - optional cancellation for this query's full lifecycle.
   * @returns the normalized result.
   */
  query(request: LspProviderQuery, source: HostSource, signal?: AbortSignal): Promise<LspQueryResult> {
    // Serialize behind prior work, but observe abort DURING the queue wait too: if an earlier query
    // hangs (e.g. a signal-less service caller), a later tool's timeout must still be able to give up
    // rather than block on the shared tail forever.
    const run = abortable(this.queue, signal)
      .then(() => this.runQuery(request, source, signal))
      .catch(async (error: unknown) => {
        if (this.isTransportFailure(error)) await this.awaitTeardownAttempt()
        throw error
      })
    // Keep the tail alive regardless of this query's outcome so the next caller still serializes. The
    // tail follows the ACTUAL prior work (this.queue), not the abortable view, so a caller giving up
    // on the wait does not deserialize the queue.
    this.queue = this.queue.then(() => run).then(() => undefined, () => undefined)
    return run
  }

  private async initialize(): Promise<void> {
    const initializeResult = await this.connection.request('initialize', {
      // A subprocess provider may run in another PID namespace or machine;
      // the host PID would let the server monitor an unrelated process.
      processId: null,
      rootUri: this.spec.workspaceUri,
      workspaceFolders: [{ uri: this.spec.workspaceUri, name: 'workspace' }],
      capabilities: CLIENT_CAPABILITIES,
      initializationOptions: this.spec.initializationOptions,
    }) as WireInitializeResult
    const capabilities = initializeResult.capabilities
    // An omitted encoding defaults to utf-16; any other value is a protocol error we reject here.
    negotiatePositionEncoding(capabilities.positionEncoding)
    this.capabilities = capabilities
    await this.connection.notify('initialized', {})
  }

  private async runQuery(request: LspProviderQuery, source: HostSource, signal?: AbortSignal): Promise<LspQueryResult> {
    if (this.disposed) throw new LspError('LSP instance was disposed', 'LSP_DISPOSED')
    /* v8 ignore next -- the abortable queue wait rejects a pre-aborted signal before runQuery; this is a belt-and-suspenders guard. */
    if (signal?.aborted) throw abortError(signal)
    // Observe abort during the handshake wait, and never pool a poisoned instance: if the wait ends
    // in failure — an abort on a still-pending handshake, OR `initialize` rejecting (utf-8
    // negotiation, malformed result) without the process exiting — tear the instance down so a
    // permanently-rejecting/pending `ready` can't make every later query for this workspace fail.
    try {
      await abortable(this.ready, signal)
    } catch (error) {
      if (!this.dead) {
        await this.awaitTeardownAttempt()
      }
      throw error
    }
    const capabilities = this.capabilities
    /* v8 ignore next -- `ready` resolves only after capabilities are set, else it rejects above; defensive. */
    if (capabilities === undefined) throw new Error('LSP instance is not initialized')
    const pushDiagnostics = usesPushDiagnostics(capabilities, request.operation)
    if (!pushDiagnostics && !supportsOperation(capabilities, request.operation)) {
      throw new LspError(`server does not support ${request.operation}`, 'LSP_UNSUPPORTED_OPERATION')
    }
    if (!supportsTransientOpen(capabilities.textDocumentSync)) {
      throw new LspError('server does not support the transient textDocument/didOpen this host requires', 'LSP_UNSUPPORTED_OPERATION')
    }

    const uri = source.fileUrl
    let opened = false
    // Code actions are computed for the diagnostics at the cursor, so they are collected first: by
    // the pull request when the server offers it, otherwise from its publications.
    const codeActions = request.operation === 'getCodeActions'
    const pullForActions = codeActions && supportsOperation(capabilities, 'getDiagnostics')
    // Subscribe before didOpen: a server may publish before the open write's callback returns.
    const published = pushDiagnostics || (codeActions && !pullForActions)
      ? new PushedDiagnostics(this.connection, uri, {
        quietMs: this.spec.pushDiagnosticsQuietMs,
        timeoutMs: this.spec.pushDiagnosticsTimeoutMs,
      })
      : undefined
    try {
      /* v8 ignore next -- guards an abort landing between the ready wait and didOpen; not deterministically reproducible. */
      if (signal?.aborted) throw abortError(signal)
      try {
        await abortable(this.connection.notify('textDocument/didOpen', {
          textDocument: { uri, languageId: request.languageId, version: 1, text: source.text },
        }), signal)
      } catch (error) {
        // A canceled backpressured write or failed stdin leaves the protocol stream unusable before
        // `opened` can arm the didClose cleanup. Teardown here makes the pool evict the instance.
        await this.awaitTeardownAttempt()
        throw error
      }
      opened = true
      if (published !== undefined) {
        const diagnostics = await abortable(published.result, signal)
        if (!codeActions) return { kind: 'diagnostics', diagnostics: normalizeDiagnostics(diagnostics) }
        return await this.codeActions(request, uri, diagnostics, capabilities, signal)
      }
      if (codeActions) {
        const report = await this.send('textDocument/diagnostic', { textDocument: { uri } }, signal)
        return await this.codeActions(request, uri, report, capabilities, signal)
      }
      const payload = await this.sendRequest(request, uri, signal)
      return this.normalize(request.operation, payload)
    } finally {
      published?.dispose()
      // A disposed or closed instance (e.g. an aborted request whose server ignored
      // `$/cancelRequest`) is already tearing down; sending didClose would race that teardown and let
      // the next queued query's document lifecycle overlap the still-active request.
      if (opened && !this.dead) {
        try {
          await this.connection.notify('textDocument/didClose', { textDocument: { uri } })
        } catch (_closeFailure: unknown) {
          // A close-write failure does not replace the settled result/error, but the instance can no
          // longer be trusted. The provider re-awaits this teardown and owns failure reporting.
          await this.awaitTeardownAttempt()
        }
      }
    }
  }

  private async sendRequest(
    request: LspProviderQuery,
    uri: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const operation = request.operation
    // The two families send different params: a cursor query names a position, a document query
    // names only the file. A positional operation without a cursor would answer about an invented
    // node, so it fails here rather than sending a fabricated `{ line: 0, character: 0 }`.
    const params = operation === 'findWorkspaceSymbols'
      ? { query: requireText(request.query, 'findWorkspaceSymbols', 'a query') }
      : isPositionalOperation(operation)
        ? {
          textDocument: { uri },
          position: requirePosition(request.position, operation),
          // findReferences always includes declarations: the caller gets no flag and impact analysis
          // never omits the defining site.
          ...(operation === 'findReferences' ? { context: { includeDeclaration: true } } : {}),
          ...(operation === 'rename' ? { newName: requireText(request.newName, 'rename', 'a new name') } : {}),
        }
        : { textDocument: { uri } }
    return await this.send(requestMethod(operation), params, signal)
  }

  /** Send one request, racing it against `signal` with the cancel-and-teardown policy of {@link raceAbort}. */
  private async send(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    const requestId = this.connection.peekNextId()
    const pending = this.connection.request(method, params)
    if (signal === undefined) return await pending
    return await this.raceAbort(pending, requestId, signal)
  }

  /**
   * Ask for the code actions at the cursor, passing the diagnostics on its line. With an
   * `actionTitle`, return only that action, resolved through `codeAction/resolve` when the server
   * left its edit for later; an action that is disabled or runs a command is returned as is.
   */
  private async codeActions(
    request: LspProviderQuery,
    uri: string,
    diagnostics: unknown,
    capabilities: WireServerCapabilities,
    signal?: AbortSignal,
  ): Promise<LspQueryResult> {
    const position = requirePosition(request.position, 'getCodeActions')
    const payload = await this.send('textDocument/codeAction', {
      textDocument: { uri },
      range: { start: position, end: position },
      // triggerKind 1 is `Invoked`: the user asked for the actions, as opposed to an automatic request.
      context: { diagnostics: diagnosticsOnLine(diagnostics, position.line), triggerKind: 1 },
    }, signal)
    const offered = normalizeCodeActions(payload)
    const resolvedWorkspaceUri = this.spec.workspaceUri
    if (request.actionTitle === undefined) {
      return { kind: 'codeActions', actions: offered.map(entry => entry.action), resolvedWorkspaceUri }
    }
    const chosen = offered.find(entry => entry.action.title === request.actionTitle)
    if (chosen === undefined) return { kind: 'codeActions', actions: [], resolvedWorkspaceUri }
    const { action } = chosen
    if (action.changes !== undefined || action.command || action.disabled !== undefined || !supportsCodeActionResolve(capabilities)) {
      return { kind: 'codeActions', actions: [action], resolvedWorkspaceUri }
    }
    const resolved = normalizeCodeActions([await this.send('codeAction/resolve', chosen.raw, signal)])
    return { kind: 'codeActions', actions: resolved.map(entry => entry.action), resolvedWorkspaceUri }
  }

  /**
   * Race a pending request against abort. On abort, send `$/cancelRequest` and give the server a
   * bounded grace to acknowledge; if it does not settle in time, invalidate and tear down the
   * instance so the still-active request cannot overlap the next queued query's document lifecycle.
   */
  private async raceAbort(send: Promise<unknown>, requestId: number, signal: AbortSignal): Promise<unknown> {
    try {
      return await abortable(send, signal)
    } catch (error) {
      if (!signal.aborted) throw error
      this.connection.cancel(requestId)
      // Wait, bounded, for the server to honor the cancellation. If it does not, the request is still
      // running: terminate the instance (disposal awaits process close) so nothing outlives the query.
      const grace = deadline(undefined, this.spec.killGraceMs, 'LSP_CANCEL_GRACE')
      try {
        // `settled` is true if the request finished (either outcome) before the grace elapsed.
        const settled = await Promise.race([
          send.then(markSettled, markSettled),
          new Promise<boolean>((resolve) => {
            /* v8 ignore next -- the cancel-grace deadline signal is freshly armed and not yet aborted here; defensive. */
            if (grace.signal.aborted) { resolve(false); return }
            grace.signal.addEventListener('abort', () => { resolve(false) }, { once: true })
          }),
        ])
        if (!settled) await this.awaitTeardownAttempt()
      } finally {
        grace[Symbol.dispose]()
      }
      throw error
    }
  }

  private normalize(operation: LspOperation, payload: unknown): LspQueryResult {    switch (operation) {
    case 'hover':
      return { kind: 'hover', hover: normalizeHover(payload) }
    case 'getDiagnostics':
      return { kind: 'diagnostics', diagnostics: normalizeDiagnostics(payload) }
    case 'getFileOutline':
      return { kind: 'symbols', symbols: normalizeDocumentSymbols(payload) }
    case 'findWorkspaceSymbols':
      return { kind: 'workspaceSymbols', symbols: normalizeWorkspaceSymbols(payload), resolvedWorkspaceUri: this.spec.workspaceUri }
    case 'rename':
      return { kind: 'workspaceEdit', changes: normalizeWorkspaceEdit(payload), resolvedWorkspaceUri: this.spec.workspaceUri }
    case 'getCodeActions':
      /* v8 ignore next 2 -- runQuery answers getCodeActions through codeActions() before this switch. */
      throw new LspError('getCodeActions is answered by codeActions()', 'LSP_MALFORMED_RESPONSE')
    default:
      // The filesystem provider owns URI syntax for the execution platform, which may differ from the
      // harness host. Preserve that coordinate through rendering instead of reparsing `spec.cwd` there.
      return { kind: 'locations', locations: normalizeLocations(payload), resolvedWorkspaceUri: this.spec.workspaceUri }
  }
  }

  private answerServerRequest(method: string, params: unknown): Promise<unknown> {
    if (method === 'workspace/configuration') {
      // Answer every requested item with the one static configuration value.
      const record = params as { items?: unknown[] } | null
      /* v8 ignore next -- a configuration request always carries an items array; the empty fallback is defensive. */
      const items = Array.isArray(record?.items) ? record.items : []
      return Promise.resolve(items.map(() => this.spec.configuration))
    }
    if (LIFECYCLE_NOOP_METHODS.has(method)) {
      // Accept lifecycle bookkeeping requests with an empty result; we register nothing dynamic.
      return Promise.resolve(null)
    }
    if (method === 'workspace/applyEdit') {
      // This host never applies edits or runs commands.
      return Promise.reject(new Error('workspace/applyEdit is not permitted by this host'))
    }
    return Promise.reject(new Error(`unsupported server request: ${method}`))
  }

  /**
   * Reject queued work, attempt graceful `shutdown`/`exit`, then escalate SIGTERM→SIGKILL, awaiting
   * process close so nothing outlives disposal.
   */
  async dispose(): Promise<void> {
    await this.startTeardown()
  }

  /** Publish disposal once and make every caller await the same quiescence boundary. */
  private startTeardown(): Promise<void> {
    this.disposed = true
    this.teardownPromise ??= this.tearDown()
    return this.teardownPromise
  }

  /** Await teardown while leaving its memoized failure for provider-level finalization. */
  private async awaitTeardownAttempt(): Promise<void> {
    try {
      await this.startTeardown()
    } catch (_teardownFailure: unknown) {
      // LocalLspProvider re-awaits the same teardown and combines it with the query outcome.
    }
  }

  private async tearDown(): Promise<void> {
    const shutdownDeadline = deadline(undefined, this.spec.shutdownTimeoutMs, 'LSP_SHUTDOWN')
    try {
      await this.gracefulShutdown(shutdownDeadline.signal)
    } catch {
      // Graceful shutdown failed or timed out; managed-range cleanup below remains authoritative.
    } finally {
      shutdownDeadline[Symbol.dispose]()
    }
    await this.forceTerminate()
  }

  /** Best-effort LSP `shutdown`/`exit`, including process close, bounded by `signal`. */
  private async gracefulShutdown(signal: AbortSignal): Promise<void> {
    await abortable(this.connection.request('shutdown', null), signal)
    await this.connection.notify('exit', null)
    await abortable(this.connection.closed, signal)
  }

  /**
   * Terminate the provider-managed range, then await the direct server result
   * and whole-range quiescence. The awaits are unbounded on purpose because
   * quiescence, not another timer, is the postcondition disposal owes callers.
   */
  private async forceTerminate(): Promise<void> {
    this.connection.terminate()
    await Promise.all([
      this.connection.closed,
      this.connection.waitForManagedRangeExit(),
    ])
  }
}

/** Server→client request methods this host acknowledges with an empty result (no dynamic registration). */
const LIFECYCLE_NOOP_METHODS = new Set([
  'window/workDoneProgress/create',
  'client/registerCapability',
  'client/unregisterCapability',
])

/** Mark a settled request in the cancel-grace race (either outcome means the request finished). */
function markSettled(): boolean {
  return true
}

/**
 * The client capabilities advertised at `initialize`: UTF-16 positions, workspace folders and
 * configuration, markdown/plaintext hover, and link support for definition/implementation. No
 * dynamic registration; the server's returned capabilities are authoritative.
 */
const CLIENT_CAPABILITIES = {
  general: { positionEncodings: ['utf-16'] },
  // The host applies a rename's edits itself, so it asks for plain text edits and no file operations.
  workspace: {
    workspaceFolders: true,
    configuration: true,
    symbol: { dynamicRegistration: false },
    workspaceEdit: { documentChanges: true, resourceOperations: [] },
  },
  textDocument: {
    synchronization: { dynamicRegistration: false },
    hover: { contentFormat: ['markdown', 'plaintext'] },
    publishDiagnostics: {},
    definition: { linkSupport: true },
    implementation: { linkSupport: true },
    references: {},
    rename: { dynamicRegistration: false, prepareSupport: false },
    // Literal actions with kinds, lazy edits through codeAction/resolve, and disabled reasons.
    codeAction: {
      dynamicRegistration: false,
      codeActionLiteralSupport: {
        codeActionKind: {
          valueSet: ['', 'quickfix', 'refactor', 'refactor.extract', 'refactor.inline', 'refactor.rewrite', 'source', 'source.organizeImports', 'source.fixAll'],
        },
      },
      isPreferredSupport: true,
      disabledSupport: true,
      dataSupport: true,
      resolveSupport: { properties: ['edit'] },
    },
  },
} as const
