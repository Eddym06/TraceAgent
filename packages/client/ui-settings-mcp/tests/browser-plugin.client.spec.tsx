// @vitest-environment jsdom
import { Context, Service } from '@eddym06/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { IconSettingsOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import { LocaleRuntime } from '@eddym06/traceagent-client-locale/client'
import { SlotRegistry } from '@eddym06/traceagent-client-ui-renderer/client'
import { resolveSlotLabel } from '@eddym06/traceagent-client-ui-slots'
import { usePinnedBrowserLanguages } from '@eddym06/traceagent-client-test-runtime'
import { apply, inject, NS } from '../src/client/index.ts'
import { McpSettingsTab } from '../src/client/McpSettingsTab.tsx'
import type { McpSettingsTabInjected } from '../src/client/McpSettingsTab.tsx'
import { apply as hostApply } from '../src/index.ts'

usePinnedBrowserLanguages('en-US')
afterEach(cleanup)

const SNAPSHOT = { path: 'p', rows: [] }
const OK = { ok: true, value: { ok: true, rowId: 'mcp-x' } }

async function bench() {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  class RemoteService extends Service {
    constructor(serviceCtx: Context) {
      super(serviceCtx, 'remote')
    }
  }
  new RemoteService(ctx)
  const remote = {
    listServers: vi.fn().mockResolvedValue({ ok: true, value: SNAPSHOT }),
    addServer: vi.fn().mockResolvedValue(OK),
    removeServer: vi.fn().mockResolvedValue(OK),
    describeServer: vi.fn().mockResolvedValue(OK),
  }
  ctx.provide('remote.mcpManager', remote)
  const open = vi.fn()
  ctx.provide('settingsNavigation', { open })
  // The Overview submenu section only needs the sidebar to exist; its face is never called here.
  ctx.provide('sidebarRight', {} as never)
  const registered: Record<string, unknown>[] = []
  const disposeCommand = vi.fn()
  ctx.provide('commandUi', {
    register: (contribution: Record<string, unknown>) => { registered.push(contribution); return disposeCommand },
  })
  return { ctx, slots: ctx.get('slots') as SlotRegistry, locale, remote, open, registered, disposeCommand }
}

function declare(slots: SlotRegistry): () => void {
  return slots.register({
    name: 'root',
    children: { 'settings.plugins.tab': { kind: 'list', scope: 'root' } },
  } as never, () => null)
}

describe('ui-settings-mcp browser plugin', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('declares only the services used by the Settings Remote contribution', () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.mcpManager', 'settingsNavigation', 'sidebarRight'])
  })

  it('registers a localized tab without reading the Remote eagerly', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()

    const entry = b.slots.entries('settings.plugins.tab')[0]!
    expect(entry.component).toBe(McpSettingsTab)
    expect(entry.options).toMatchObject({ id: 'mcp', order: 20 })
    expect(entry.locale).toBe(NS)
    expect(resolveSlotLabel(entry.options.label)).toBe('MCP')
    expect(b.remote.listServers).not.toHaveBeenCalled()
    await b.ctx.fiber.dispose()
  })

  it('contributes a /mcp composer command that opens the MCP tab and leaves on disposal', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()

    expect(b.registered).toHaveLength(1)
    const command = b.registered[0] as {
      name: string
      icon: unknown
      label: () => string
      description: () => string
      available: () => boolean
      ui: { kind: string; run: () => void }
    }
    expect(command.name).toBe('mcp')
    expect(command.icon).toBe(IconSettingsOutline16)
    expect(command.label()).toBe('MCP')
    expect(command.description()).toBe('Manage MCP servers')
    b.locale.setLocale('en')
    expect(command.description()).toBe('Manage MCP servers')
    expect(command.available()).toBe(true)
    expect(command.ui.kind).toBe('action')
    command.ui.run()
    expect(b.open).toHaveBeenCalledExactlyOnceWith('plugins', 'mcp')

    await b.ctx.fiber.dispose()
    expect(b.disposeCommand).toHaveBeenCalledOnce()
  })

  it('forwards every call to the Remote and turns a failed result into an error', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.plugins.tab')[0]!.inject as unknown as () => McpSettingsTabInjected)()

    await expect(injected.list()).resolves.toEqual(SNAPSHOT)
    await injected.add({ serverName: 'files', transport: 'stdio', command: 'npx' })
    expect(b.remote.addServer).toHaveBeenCalledWith({ serverName: 'files', transport: 'stdio', command: 'npx' })
    await injected.remove('mcp-x')
    expect(b.remote.removeServer).toHaveBeenCalledWith({ id: 'mcp-x' })
    await injected.describe('mcp-x')
    expect(b.remote.describeServer).toHaveBeenLastCalledWith({ id: 'mcp-x' })
    await injected.describe('mcp-x', 'Note.')
    expect(b.remote.describeServer).toHaveBeenLastCalledWith({ id: 'mcp-x', description: 'Note.' })

    b.remote.listServers.mockResolvedValueOnce({ ok: false, error: { code: 'REMOTE_ERROR', message: 'unavailable' } })
    await expect(injected.list()).rejects.toThrow('mcpManager.listServers failed: REMOTE_ERROR: unavailable')
    await b.ctx.fiber.dispose()
  })

  it('follows locale and recovers across late declaration and declarer reload', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries('settings.plugins.tab')).toHaveLength(0)

    const stop = declare(b.slots)
    await vi.waitFor(() => { expect(b.slots.entries('settings.plugins.tab')).toHaveLength(1) })
    b.locale.setLocale('en')
    expect(resolveSlotLabel(b.slots.entries('settings.plugins.tab')[0]!.options.label)).toBe('MCP')

    stop()
    expect(b.slots.entries('settings.plugins.tab')).toHaveLength(0)
    declare(b.slots)
    await vi.waitFor(() => {
      expect(b.slots.entries('settings.plugins.tab')[0]?.component).toBe(McpSettingsTab)
    })

    await fiber.dispose()
    expect(b.slots.entries('settings.plugins.tab')).toHaveLength(0)
    await b.ctx.fiber.dispose()
  })
})
