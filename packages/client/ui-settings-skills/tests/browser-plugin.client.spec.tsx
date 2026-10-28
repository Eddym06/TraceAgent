// @vitest-environment jsdom
import { Context, Service } from '@eddym06/cordis'
import { describe, expect, it, vi } from 'vitest'
import { IconSkillOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import { LocaleRuntime } from '@eddym06/traceagent-client-locale/client'
import { SlotRegistry } from '@eddym06/traceagent-client-ui-renderer/client'
import { resolveSlotLabel } from '@eddym06/traceagent-client-ui-slots'
import { usePinnedBrowserLanguages } from '@eddym06/traceagent-client-test-runtime'
import { apply, inject, NS } from '../src/client/index.ts'
import { SkillsSettingsTab } from '../src/client/SkillsSettingsTab.tsx'
import type { SkillsSettingsTabInjected } from '../src/client/SkillsSettingsTab.tsx'
import { apply as hostApply } from '../src/index.ts'

usePinnedBrowserLanguages('en-US')

const SNAPSHOT = { root: 'r', skills: [] }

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
    listSkills: vi.fn().mockResolvedValue({ ok: true, value: SNAPSHOT }),
    createSkill: vi.fn().mockResolvedValue({ ok: true, value: { ok: true } }),
    removeSkill: vi.fn().mockResolvedValue({ ok: true, value: { ok: true } }),
    describeSkill: vi.fn().mockResolvedValue({ ok: true, value: { ok: true } }),
  }
  ctx.provide('remote.skillManager', remote)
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

describe('ui-settings-skills browser plugin', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('declares only the services used by the Settings Remote contribution', () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.skillManager', 'settingsNavigation', 'sidebarRight'])
  })

  it('registers a localized tab without reading the Remote eagerly', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const entry = b.slots.entries('settings.plugins.tab')[0]!
    expect(entry.component).toBe(SkillsSettingsTab)
    expect(entry.options).toMatchObject({ id: 'skills', order: 30 })
    expect(entry.locale).toBe(NS)
    expect(resolveSlotLabel(entry.options.label)).toBe('Skills')
    b.locale.setLocale('en')
    expect(resolveSlotLabel(entry.options.label)).toBe('Skills')
    expect(b.remote.listSkills).not.toHaveBeenCalled()
    await b.ctx.fiber.dispose()
  })

  it('contributes a /skill composer command that opens the Skills tab and leaves on disposal', async () => {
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
    expect(command.name).toBe('skill')
    expect(command.icon).toBe(IconSkillOutline16)
    expect(command.description()).toBe('Manage skills')
    b.locale.setLocale('en')
    expect(command.label()).toBe('Skills')
    expect(command.description()).toBe('Manage skills')
    expect(command.ui.kind).toBe('action')
    command.ui.run()
    expect(b.open).toHaveBeenCalledExactlyOnceWith('plugins', 'skills')
    await b.ctx.fiber.dispose()
    expect(b.disposeCommand).toHaveBeenCalledOnce()
  })

  it('forwards every call to the Remote and turns a failed result into an error', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('settings.plugins.tab')[0]!.inject as unknown as () => SkillsSettingsTabInjected)()
    await expect(injected.list()).resolves.toEqual(SNAPSHOT)
    await injected.create({ name: 'a-skill', body: 'x' })
    expect(b.remote.createSkill).toHaveBeenCalledWith({ name: 'a-skill', body: 'x' })
    await injected.remove('a-skill')
    expect(b.remote.removeSkill).toHaveBeenCalledWith({ name: 'a-skill' })
    await injected.describe('a-skill')
    expect(b.remote.describeSkill).toHaveBeenLastCalledWith({ name: 'a-skill' })
    await injected.describe('a-skill', 'Note.')
    expect(b.remote.describeSkill).toHaveBeenLastCalledWith({ name: 'a-skill', description: 'Note.' })
    b.remote.listSkills.mockResolvedValueOnce({ ok: false, error: { code: 'REMOTE_ERROR', message: 'unavailable' } })
    await expect(injected.list()).rejects.toThrow('skillManager.listSkills failed: REMOTE_ERROR: unavailable')
    await b.ctx.fiber.dispose()
  })
})
