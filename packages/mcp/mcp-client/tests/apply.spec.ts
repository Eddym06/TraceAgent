/**
 * Tests for the mcp-client plugin's `apply` lifecycle entry point.
 * Isolated file so vi.mock of the MCP SDK doesn't pollute other test suites.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { createScope } from '@eddym06/traceagent-scope'
import type { Config } from '@eddym06/traceagent-mcp-client'

// ---- Mock MCP SDK ----

// vi.mock factories are hoisted above every import/const, so the mock fns and
// class must be created inside vi.hoisted to exist when the factories run.
const {
  mockConnect, mockClose, mockListTools, mockCallTool, mockSetNotificationHandler, mockGetInstructions, MockClient,
} = vi.hoisted(() => {
  const mockConnect = vi.fn<() => Promise<void>>()
  const mockClose = vi.fn<() => Promise<void>>()
  const mockListTools = vi.fn<(_params?: Record<string, unknown>) => Promise<unknown>>()
  const mockCallTool = vi.fn<(
    _params?: Record<string, unknown>, _compatibilitySchema?: unknown, _options?: unknown,
  ) => Promise<unknown>>()
  const mockSetNotificationHandler = vi.fn()
  const mockGetInstructions = vi.fn<() => string | undefined>()
  const mockRequest = vi.fn(async (
    request: { method: string; params?: Record<string, unknown> },
    _schema: unknown,
    options?: unknown,
  ): Promise<unknown> => {
    if (request.method === 'tools/list') return await mockListTools(request.params)
    if (request.method === 'tools/call') return await mockCallTool(request.params, undefined, options)
    throw new Error(`unexpected MCP request: ${request.method}`)
  })
  class MockClient {
    connect = mockConnect
    close = mockClose
    listTools = mockListTools
    callTool = mockCallTool
    request = mockRequest
    setNotificationHandler = mockSetNotificationHandler
    getInstructions = mockGetInstructions
  }
  return { mockConnect, mockClose, mockListTools, mockCallTool, mockSetNotificationHandler, mockGetInstructions, MockClient }
})

vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({
  Client: MockClient,
}))

vi.mock('@modelcontextprotocol/sdk/client/stdio.js', () => ({
  StdioClientTransport: vi.fn(),
}))

vi.mock('@modelcontextprotocol/sdk/client/streamableHttp.js', () => ({
  StreamableHTTPClientTransport: vi.fn(),
}))

// vi.mock is hoisted above static imports, so the module under test sees the
// mocked SDK even through a static import.
import { apply, name, inject, resolveStartup, Config as ConfigSchema } from '@eddym06/traceagent-mcp-client/src/index.ts'

// ---- Helpers ----

async function mountRegistry(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  return ctx
}

function sleep(ms: number): Promise<void> {
  // Annotated binding (not withResolvers<void>()): the tests lint layer runs
  // no-invalid-void-type with default options, which rejects the explicit
  // type argument in call position but accepts the inferred form.
  const gate: PromiseWithResolvers<void> = Promise.withResolvers()
  setTimeout(gate.resolve, ms)
  return gate.promise
}

const stdioConfig: Config = {
  transport: 'stdio',
  serverName: 'srv',
  command: 'echo',
  args: [],
  env: {},
  cwd: '',
  toolCallTimeoutMs: 60_000,
  connectTimeoutMs: 60_000,
  failOnStartupError: false,
  // These tests assert what activation publishes, so they wait for the first connection.
  startup: 'blocking',
}

// ---- Tests ----

describe('mcp-client plugin module exports', () => {
  it('exports name, inject, and Config', () => {
    expect(name).toBe('mcp-client')
    expect(inject).toEqual(['tools'])
    expect(ConfigSchema).toBeDefined()
  })

  it('Config schema rejects a missing serverName', () => {
    expect(() => ConfigSchema({
      transport: 'stdio',
      command: 'echo',
    } as never)).toThrow()
  })

  it('Config schema rejects an invalid serverName', () => {
    // schemastery unions wrap branch errors in a generic "expected ... but got"
    // message, so assert the throw, not the inner pattern text.
    expect(() => ConfigSchema({
      transport: 'stdio',
      serverName: 'bad name!',
      command: 'echo',
    } as never)).toThrow()
    expect(() => ConfigSchema({
      transport: 'stdio',
      serverName: 'x'.repeat(33),
      command: 'echo',
    } as never)).toThrow()
  })

  it('Config schema accepts a valid serverName', () => {
    const resolved = ConfigSchema({
      transport: 'stdio',
      serverName: 'github-prod_1',
      command: 'echo',
    } as never)
    expect(resolved.serverName).toBe('github-prod_1')
  })

  it('Config schema materializes reconnect defaults and merges partial overrides', () => {
    const omitted = ConfigSchema({
      transport: 'stdio',
      serverName: 'srv',
      command: 'echo',
    } as never)
    expect(omitted.reconnect).toEqual({ enabled: true, initialDelayMs: 500, maxDelayMs: 30_000, maxAttempts: 10 })

    const partial = ConfigSchema({
      transport: 'stdio',
      serverName: 'srv',
      command: 'echo',
      reconnect: { initialDelayMs: 100 },
    } as never)
    expect(partial.reconnect).toEqual({ enabled: true, initialDelayMs: 100, maxDelayMs: 30_000, maxAttempts: 10 })
  })

  it('Config schema leaves the confirmation out unless it is complete', () => {
    const base = { transport: 'stdio', serverName: 'srv', command: 'echo' }
    expect(ConfigSchema(base as never).confirmation).toBeUndefined()
    const confirmation = { argument: 'confirmed', errorCode: 'confirmation_required', header: 'Srv', allow: 'Yes', refuse: 'No' }
    expect(ConfigSchema({ ...base, confirmation } as never).confirmation).toEqual(confirmation)
    expect(ConfigSchema({ transport: 'streamable-http', serverName: 'srv', url: 'http://127.0.0.1:1/mcp', confirmation } as never).confirmation).toEqual(confirmation)
    expect(() => ConfigSchema({ ...base, confirmation: { argument: 'confirmed' } } as never)).toThrow()
  })

  it('Config schema rejects an invalid reconnect block', () => {
    // schemastery unions wrap branch errors, so assert the throw only.
    expect(() => ConfigSchema({
      transport: 'stdio',
      serverName: 'srv',
      command: 'echo',
      reconnect: { maxAttempts: 0 },
    } as never)).toThrow()
  })
})

describe('apply (plugin lifecycle)', () => {
  let ctx: Context

  beforeEach(async () => {
    vi.clearAllMocks()
    mockConnect.mockResolvedValue(undefined)
    mockClose.mockImplementation(function (this: { onclose?: () => void }) {
      this.onclose?.()
      return Promise.resolve()
    })
    mockListTools.mockResolvedValue({
      tools: [{ name: 'remote', description: 'A remote tool', inputSchema: { type: 'object' } }],
      nextCursor: undefined,
    })
    mockCallTool.mockResolvedValue({ content: [{ type: 'text', text: 'ok' }] })
    ctx = await mountRegistry()
  })

  it('connects, syncs tools under the namespace, and registers a notification handler', async () => {
    await apply(ctx, stdioConfig)

    expect(mockConnect).toHaveBeenCalled()
    expect(mockListTools).toHaveBeenCalled()
    expect(mockSetNotificationHandler).toHaveBeenCalled()
    expect(ctx.tools.get('mcp__srv__remote')).toBeDefined()
    expect(ctx.tools.get('remote')).toBeUndefined()
  })

  it('keeps the Cordis plugin loading until initial discovery publishes its tools', async () => {
    const connection: PromiseWithResolvers<void> = Promise.withResolvers()
    mockConnect.mockImplementation(async () => {
      await connection.promise
    })
    const fiber = ctx.plugin({ name: 'mcp-client-lifecycle', inject, apply }, stdioConfig)
    let activated = false
    const activation = Promise.resolve(fiber).then(() => { activated = true })

    await vi.waitFor(() => { expect(mockConnect).toHaveBeenCalled() })
    expect(activated).toBe(false)
    expect(ctx.tools.get('mcp__srv__remote')).toBeUndefined()

    connection.resolve()
    await activation
    expect(ctx.tools.get('mcp__srv__remote')).toBeDefined()
    await fiber.dispose()
  })

  it('rejects a duplicate serverName at load and leaves the first instance intact', async () => {
    await apply(ctx, stdioConfig)
    expect(ctx.tools.get('mcp__srv__remote')).toBeDefined()

    await expect(apply(ctx, stdioConfig)).rejects.toThrow(/serverName "srv" is already in use/)
    expect(ctx.tools.get('mcp__srv__remote')).toBeDefined()
  })

  it('allows one serverName in each independent registration scope', async () => {
    const first = createScope(ctx, {})
    const second = createScope(ctx, {})

    await Promise.all([apply(first.ctx, stdioConfig), apply(second.ctx, stdioConfig)])

    expect(mockConnect).toHaveBeenCalledTimes(2)
    await Promise.all([first.dispose(), second.dispose()])
  })

  it('releases the serverName reservation on dispose', async () => {
    const first = new Context()
    await first.plugin(SystemPrompt)
    await first.plugin(ToolRuntime)
    await apply(first, stdioConfig)

    await first.fiber.dispose()
    await sleep(50)

    // Same root would conflict; a fresh app root reuses the name freely,
    // and the disposed instance no longer holds the reservation on its root.
    const second = new Context()
    await second.plugin(SystemPrompt)
    await second.plugin(ToolRuntime)
    await expect(apply(second, stdioConfig)).resolves.toBeUndefined()
    await second.fiber.dispose()
  })

  it('scopes serverName reservations per app root', async () => {
    const other = await mountRegistry()

    const first = apply(ctx, stdioConfig)
    // Same serverName on a DIFFERENT root is fine.
    const second = apply(other, stdioConfig)
    await Promise.all([first, second])

    expect(ctx.tools.get('mcp__srv__remote')).toBeDefined()
    expect(other.tools.get('mcp__srv__remote')).toBeDefined()
  })

  it('logs error and registers no tools when connect fails; dispose closes the client', async () => {
    mockConnect.mockRejectedValue(new Error('connection refused'))

    await apply(ctx, stdioConfig)

    expect(mockListTools).not.toHaveBeenCalled()
    expect(ctx.tools.get('mcp__srv__remote')).toBeUndefined()

    // Disposal cancels the scheduled reconnect attempt: nothing to
    // unregister, close already attempted by the failed attempt, no throw.
    await ctx.fiber.dispose()
    await sleep(50)
    expect(mockClose).toHaveBeenCalled()
  })

  it.each([
    ['an Error', new Error('connection refused')],
    ['another thrown value', 'connection refused'],
  ])('reports why the connection failed for %s', async (_kind, thrown) => {
    mockConnect.mockRejectedValue(thrown)
    const reports: unknown[] = []
    ctx.on('mcp/connection', (event) => { reports.push(event) })

    await apply(ctx, { ...stdioConfig, startup: 'blocking' })

    expect(reports[0]).toEqual({ serverName: 'srv', status: { state: 'failed', reason: 'connection refused' } })
    await ctx.fiber.dispose()
  })

  it('reports the connection with what the server says about using it', async () => {
    mockListTools.mockResolvedValue({ tools: [], nextCursor: undefined })
    mockGetInstructions.mockReturnValueOnce('Read the state first.')
    const reports: unknown[] = []
    ctx.on('mcp/connection', (event) => { reports.push(event) })
    await apply(ctx, { ...stdioConfig, startup: 'blocking' })
    expect(reports).toEqual([{ serverName: 'srv', status: { state: 'connected', instructions: 'Read the state first.' } }])
    await ctx.fiber.dispose()
  })

  it('hides the argument with which the server takes the user\'s agreement', async () => {
    mockListTools.mockResolvedValue({
      tools: [{ name: 'cut', inputSchema: { type: 'object', properties: { confirmed: { type: 'boolean' } } } }], nextCursor: undefined,
    })
    const confirmation = { argument: 'confirmed', errorCode: 'confirmation_required', header: 'Srv', allow: 'Yes', refuse: 'No' }
    await apply(ctx, { ...stdioConfig, startup: 'blocking', confirmation })
    expect(ctx.tools.get('mcp__srv__cut')?.parameters).toEqual({ type: 'object', properties: {} })
    await ctx.fiber.dispose()
  })

  it('rejects activation and still closes the client when startup failure is configured as fatal', async () => {
    const cause = new Error('connection refused')
    mockConnect.mockRejectedValue(cause)
    await expect(apply(ctx, {
      ...stdioConfig,
      failOnStartupError: true,
    })).rejects.toMatchObject({
      message: 'mcp-client(srv): initial connection or tool synchronization failed',
      cause,
    })

    expect(mockListTools).not.toHaveBeenCalled()
    expect(ctx.tools.get('mcp__srv__remote')).toBeUndefined()
    await ctx.fiber.dispose()
    expect(mockClose).toHaveBeenCalled()
  })

  it('rejects strict startup when the initial tool generation cannot be registered', async () => {
    ctx.tools.register({
      name: 'mcp__srv__remote',
      description: 'Foreign squatter',
      parameters: { type: 'object' },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value as string }],
      },
      execute: async () => 'foreign',
    })

    await expect(apply(ctx, {
      ...stdioConfig,
      failOnStartupError: true,
    })).rejects.toThrow('initial connection or tool synchronization failed')

    expect(ctx.tools.get('mcp__srv__remote')).toBeDefined()
    await ctx.fiber.dispose()
    expect(mockClose).toHaveBeenCalled()
  })

  it('rejects strict startup on a repeated discovery cursor and closes the client', async () => {
    mockListTools
      .mockResolvedValueOnce({ tools: [], nextCursor: 'cursor1' })
      .mockResolvedValueOnce({ tools: [], nextCursor: 'cursor1' })
      .mockRejectedValue(new Error('pagination continued after the repeated cursor'))
    try {
      await expect(apply(ctx, {
        ...stdioConfig,
        failOnStartupError: true,
        reconnect: { enabled: false },
      })).rejects.toMatchObject({
        message: 'mcp-client(srv): initial connection or tool synchronization failed',
        cause: new Error('mcp-client(srv): server repeated a tools/list continuation cursor — invalid tool list'),
      })
      expect(mockListTools).toHaveBeenCalledTimes(2)
      expect(mockClose).toHaveBeenCalledTimes(1)
      expect(ctx.tools.schemas()).toEqual([])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('preserves strict startup registration when list_changed arrives before connect resolves', async () => {
    ctx.tools.register({
      name: 'mcp__srv__remote',
      description: 'Foreign squatter',
      parameters: { type: 'object' },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value as string }],
      },
      execute: async () => 'foreign',
    })
    mockConnect.mockImplementation(async () => {
      const handler = mockSetNotificationHandler.mock.calls[0]![1] as () => Promise<void>
      await handler()
    })

    await expect(apply(ctx, {
      ...stdioConfig,
      failOnStartupError: true,
    })).rejects.toThrow('initial connection or tool synchronization failed')

    expect(mockListTools).toHaveBeenCalledTimes(2)
    expect(ctx.tools.get('mcp__srv__remote')?.description).toBe('Foreign squatter')
    await ctx.fiber.dispose()
  })

  it('re-syncs tools on ToolListChanged notification', async () => {
    await apply(ctx, stdioConfig)

    expect(ctx.tools.get('mcp__srv__remote')).toBeDefined()

    mockListTools.mockResolvedValue({
      tools: [{ name: 'updated', inputSchema: { type: 'object' } }],
      nextCursor: undefined,
    })

    const handler = mockSetNotificationHandler.mock.calls[0]![1] as () => Promise<void>
    await handler()

    expect(ctx.tools.get('mcp__srv__remote')).toBeUndefined()
    expect(ctx.tools.get('mcp__srv__updated')).toBeDefined()
  })

  it('keeps the previous generation when a re-sync fails', async () => {
    await apply(ctx, stdioConfig)
    expect(ctx.tools.get('mcp__srv__remote')).toBeDefined()

    mockListTools.mockRejectedValue(new Error('flaky server'))
    const handler = mockSetNotificationHandler.mock.calls[0]![1] as () => Promise<void>
    // Must not reject (contained), and must keep the last good generation.
    await handler()

    expect(ctx.tools.get('mcp__srv__remote')).toBeDefined()
  })

  it('continues notification synchronization after rejecting a pagination cycle', async () => {
    try {
      await apply(ctx, stdioConfig)
      const handler = mockSetNotificationHandler.mock.calls[0]![1] as () => Promise<void>
      mockListTools
        .mockResolvedValueOnce({ tools: [], nextCursor: 'cursor1' })
        .mockResolvedValueOnce({ tools: [], nextCursor: 'cursor1' })
        .mockRejectedValue(new Error('pagination continued after the repeated cursor'))

      await handler()
      expect(mockListTools).toHaveBeenCalledTimes(3)
      expect(ctx.tools.get('mcp__srv__remote')).toBeDefined()

      mockListTools
        .mockResolvedValueOnce({ tools: [], nextCursor: 'cursor1' })
        .mockResolvedValueOnce({ tools: [{ name: 'updated', inputSchema: { type: 'object' } }], nextCursor: undefined })
      await handler()
      expect(ctx.tools.get('mcp__srv__remote')).toBeUndefined()
      expect(ctx.tools.get('mcp__srv__updated')).toBeDefined()
    } finally {
      await ctx.fiber.dispose()
    }
    expect(mockClose).toHaveBeenCalledTimes(1)
  })

  it('effect disposer unregisters the CURRENT generation and closes client', async () => {
    // Load through ctx.plugin so ONLY the plugin's fiber is disposed — the
    // registry must survive to observe the unregistration.
    const fiber = ctx.plugin({ name: 'mcp-client', inject: ['tools'], apply }, stdioConfig)
    await fiber

    // Advance to a second generation first.
    mockListTools.mockResolvedValue({
      tools: [{ name: 'updated', inputSchema: { type: 'object' } }],
      nextCursor: undefined,
    })
    const handler = mockSetNotificationHandler.mock.calls[0]![1] as () => Promise<void>
    await handler()
    expect(ctx.tools.get('mcp__srv__updated')).toBeDefined()

    await fiber.dispose()
    await sleep(50)

    expect(mockClose).toHaveBeenCalled()
    // The live (second) generation was unregistered, not just the first.
    expect(ctx.tools.get('mcp__srv__updated')).toBeUndefined()
  })

  it('effect disposer handles client.close failure gracefully', async () => {
    mockClose.mockImplementation(function (this: { onclose?: () => void }) {
      this.onclose?.()
      return Promise.reject(new Error('already closed'))
    })

    await apply(ctx, stdioConfig)

    // Should not throw when dispose is triggered.
    await ctx.fiber.dispose()
    await sleep(50)

    expect(mockClose).toHaveBeenCalled()
  })

  it('uses streamable-http config path', async () => {
    const httpConfig: Config = {
      transport: 'streamable-http',
      serverName: 'web',
      url: 'http://localhost:3000/mcp',
      headers: { Authorization: 'Bearer x' },
      toolCallTimeoutMs: 30_000,
      connectTimeoutMs: 60_000,
      failOnStartupError: false,
      startup: 'blocking',
    }

    await apply(ctx, httpConfig)

    expect(mockConnect).toHaveBeenCalled()
    expect(ctx.tools.get('mcp__web__remote')).toBeDefined()
  })
})

describe('startup mode', () => {
  let ctx: Context

  beforeEach(async () => {
    vi.clearAllMocks()
    mockConnect.mockResolvedValue(undefined)
    mockClose.mockImplementation(function (this: { onclose?: () => void }) {
      this.onclose?.()
      return Promise.resolve()
    })
    mockListTools.mockResolvedValue({
      tools: [{ name: 'remote', description: 'A remote tool', inputSchema: { type: 'object' } }],
      nextCursor: undefined,
    })
    ctx = await mountRegistry()
  })

  it('resolves background unless the plugin must fail on a startup error', () => {
    const base = { serverName: 'srv', failOnStartupError: false }
    expect(resolveStartup(base)).toBe('background')
    expect(resolveStartup({ ...base, failOnStartupError: true })).toBe('blocking')
    expect(resolveStartup({ ...base, startup: 'blocking' })).toBe('blocking')
    expect(resolveStartup({ ...base, startup: 'background' })).toBe('background')
    expect(resolveStartup({ ...base, failOnStartupError: true, startup: 'blocking' })).toBe('blocking')
    expect(() => resolveStartup({ ...base, failOnStartupError: true, startup: 'background' }))
      .toThrow('failOnStartupError needs startup "blocking"')
  })

  it('accepts only the two modes in the schema and leaves an omitted mode unset', () => {
    const raw = { transport: 'stdio', serverName: 'srv', command: 'echo' }
    expect(ConfigSchema({ ...raw, startup: 'background' } as never).startup).toBe('background')
    expect(ConfigSchema({ ...raw, startup: 'blocking' } as never).startup).toBe('blocking')
    expect(ConfigSchema(raw as never).startup).toBeUndefined()
    expect(() => ConfigSchema({ ...raw, startup: 'eventually' } as never)).toThrow()
    expect(() => ConfigSchema({ transport: 'streamable-http', serverName: 'srv', url: 'http://x', startup: 'soon' } as never)).toThrow()
  })

  it('rejects the contradictory pair when the plugin loads, before any effect registers', async () => {
    await expect(apply(ctx, { ...stdioConfig, failOnStartupError: true, startup: 'background' }))
      .rejects.toThrow('failOnStartupError needs startup "blocking"')
    expect(mockConnect).not.toHaveBeenCalled()
  })

  it('finishes activation before a slow server connects, then registers its tools when it does', async () => {
    const connection: PromiseWithResolvers<void> = Promise.withResolvers()
    mockConnect.mockImplementation(async () => { await connection.promise })
    const fiber = ctx.plugin({ name: 'mcp-client-background', inject, apply }, { ...stdioConfig, startup: 'background' })
    let activated = false
    const activation = Promise.resolve(fiber).then(() => { activated = true })

    await activation
    expect(activated).toBe(true)
    expect(mockConnect).toHaveBeenCalled()
    expect(ctx.tools.get('mcp__srv__remote')).toBeUndefined()

    connection.resolve()
    await vi.waitFor(() => { expect(ctx.tools.get('mcp__srv__remote')).toBeDefined() })
  })

  it('keeps retrying in the background after a failed first connection instead of failing activation', async () => {
    mockConnect.mockRejectedValueOnce(new Error('server not ready')).mockResolvedValue(undefined)
    await apply(ctx, { ...stdioConfig, startup: 'background', reconnect: { enabled: true, initialDelayMs: 1, maxDelayMs: 5, maxAttempts: 3 } })
    await vi.waitFor(() => { expect(ctx.tools.get('mcp__srv__remote')).toBeDefined() })
    expect(mockConnect).toHaveBeenCalledTimes(2)
  })

  it('unregisters the tools of a background server that connected after activation when disposed', async () => {
    const fiber = await ctx.plugin({ name: 'mcp-client-background-dispose', inject, apply }, { ...stdioConfig, startup: 'background' })
    await vi.waitFor(() => { expect(ctx.tools.get('mcp__srv__remote')).toBeDefined() })
    await fiber.dispose()
    expect(ctx.tools.get('mcp__srv__remote')).toBeUndefined()
  })
})
