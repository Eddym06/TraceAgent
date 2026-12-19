/**
 * The Context row's wiring: the dictionaries it registers, the seat it fills, the
 * MCP list it hands the row, and its removal when the plugin goes.
 *
 * The context, slot, and locale faces are recorders, because what matters here is
 * what was handed to them and that every registration is gone after the effects
 * dispose, which is what makes a reload safe. The row's rendering has its own spec.
 */
import { describe, expect, it, vi } from 'vitest'
import type { Context as ClientContext } from '@eddym06/cordis'
import { apply, inject } from '../src/client/index.ts'
import { apply as hostApply } from '../src/index.ts'
import { ContextSection } from '../src/client/ContextSection.tsx'
import { en, NS, es } from '../src/client/locales.ts'

interface Recorded {
  name: string
  id?: string
  order?: number
  locale?: string
  inject?: () => { list: () => Promise<unknown>; listSkills: () => Promise<unknown> }
  component?: unknown
}

function boot() {
  const disposers: (() => void)[] = []
  const registered: Recorded[] = []
  const dictionaries = new Map<string, unknown>()
  const listServers = vi.fn()
  const listSkills = vi.fn()

  const slots = {
    inject: (_name: string, register: () => unknown) => {
      const dispose = register()
      disposers.push(dispose as () => void)
      return () => {}
    },
    register: (options: Omit<Recorded, 'component'>, component: unknown) => {
      const entry: Recorded = { ...options, component }
      registered.push(entry)
      return () => { registered.splice(registered.indexOf(entry), 1) }
    },
  }
  const locale = {
    register: (namespace: string, dicts: unknown) => {
      dictionaries.set(namespace, dicts)
      return () => { dictionaries.delete(namespace) }
    },
  }

  const ctx = {
    effect: (body: () => unknown) => {
      const dispose = body()
      disposers.push(dispose as () => void)
      return dispose
    },
    locale,
    slots,
    remote: { mcpManager: { listServers }, skillManager: { listSkills } },
  } as unknown as ClientContext

  apply(ctx)

  /** Run the recorded disposers in reverse, as a reload does. */
  const dispose = (): void => {
    for (const disposer of [...disposers].reverse()) disposer()
  }
  return { registered, dictionaries, listServers, listSkills, dispose }
}

describe('ui-sidebar-context apply', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('injects the seats and the MCP and skill Remotes, and registers the row under the Overview seat', () => {
    const { registered, dictionaries } = boot()
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.mcpManager', 'remote.skillManager'])
    expect(dictionaries.get(NS)).toEqual({ es, en })
    expect(registered.map(entry => [entry.name, entry.id, entry.order, entry.locale, entry.component])).toEqual([
      ['sidebar.right.overview.more', 'context', 10, NS, ContextSection],
    ])
  })

  it('asks the MCP manager for the profile servers and reports a refused call by code', async () => {
    const { registered, listServers } = boot()
    const source = registered[0]?.inject?.()
    if (source === undefined) throw new Error('expected the row to inject its source')

    listServers.mockResolvedValueOnce({ ok: true, value: { path: '/p', rows: [] } })
    await expect(source.list()).resolves.toEqual({ path: '/p', rows: [] })
    expect(listServers).toHaveBeenCalledOnce()

    listServers.mockResolvedValueOnce({ ok: false, error: { code: 'remote/failed', message: 'no host' } })
    await expect(source.list()).rejects.toThrow('mcpManager.listServers failed: remote/failed: no host')
  })

  it('asks the skill manager for the installed skills and reports a refused call by code', async () => {
    const { registered, listSkills } = boot()
    const source = registered[0]?.inject?.()
    if (source === undefined) throw new Error('expected the row to inject its source')

    listSkills.mockResolvedValueOnce({ ok: true, value: { root: '/s', skills: [] } })
    await expect(source.listSkills()).resolves.toEqual({ root: '/s', skills: [] })
    expect(listSkills).toHaveBeenCalledOnce()

    listSkills.mockResolvedValueOnce({ ok: false, error: { code: 'remote/failed', message: 'no host' } })
    await expect(source.listSkills()).rejects.toThrow('skillManager.listSkills failed: remote/failed: no host')
  })

  it('removes both registrations when the effects dispose', () => {
    const { registered, dictionaries, dispose } = boot()
    expect(registered).toHaveLength(1)
    expect(dictionaries.has(NS)).toBe(true)
    dispose()
    expect(registered).toHaveLength(0)
    expect(dictionaries.has(NS)).toBe(false)
  })
})
