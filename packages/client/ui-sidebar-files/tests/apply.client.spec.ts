/**
 * The plugin's registrations, and their removal when the plugin goes.
 *
 * The registry is real, because "registered" means what it says a type is; the
 * slot, locale, and Remote faces are recorders, because what matters here is
 * what was handed to them — one body seat under the type's id with its store
 * and face — and that every registration is gone after dispose, which is what
 * makes a reload safe.
 */
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { SidebarRightTabRegistry } from '@eddym06/traceagent-client-ui-sidebar-right/src/client/tab-registry.ts'
import { FILES_ID, FILES_KIND } from '../src/client/definition.tsx'
import { GIT_ID, GIT_KIND } from '../src/client/git-definition.tsx'
import { apply, inject } from '../src/client/index.ts'
import { apply as hostApply } from '../src/index.ts'
import { FilesBody } from '../src/client/FilesBody.tsx'
import { FilesTitle } from '../src/client/FilesTitle.tsx'
import { GitPanel } from '../src/client/GitPanel.tsx'
import { GitTitle } from '../src/client/GitTitle.tsx'
import { FilesRow, GitControlRow, ReviewRow } from '../src/client/OverviewRows.tsx'
import { en, es } from '../src/client/locales.ts'

interface Recorded {
  name: string
  key: string
  locale: string
  store: unknown
  inject: unknown
  component: unknown
}

async function boot() {
  const ctx = new Context()
  const tabs = new SidebarRightTabRegistry(ctx)
  const registered: Recorded[] = []
  const slots = {
    inject: vi.fn((_name: string, register: () => () => void) => register()),
    register: vi.fn((options: Omit<Recorded, 'component'>, component: unknown) => {
      const entry: Recorded = { ...options, component }
      registered.push(entry)
      return () => { registered.splice(registered.indexOf(entry), 1) }
    }),
  }
  const dictionaries = new Map<string, unknown>()
  const locale = {
    // Copy is the dictionary's contract; the key stands in for the translation.
    bind: vi.fn(() => (key: string) => key),
    // A single-language registration (e.g. Spanish) is kept apart from the
    // zh/en bundle so the bundle assertion stays about the bundle.
    register: vi.fn((ns: string, dicts: unknown, dict?: unknown) => {
      if (typeof dicts === 'string') {
        dictionaries.set(`${ns}:${dicts}`, dict)
        return () => { dictionaries.delete(`${ns}:${dicts}`) }
      }
      dictionaries.set(ns, dicts)
      return () => { dictionaries.delete(ns) }
    }),
  }
  const workspaceFiles = { list: vi.fn(), changes: vi.fn() }
  const workspaceGit = { status: vi.fn(), branch: vi.fn(), apply: vi.fn(), commit: vi.fn(), sync: vi.fn(), sessionStatus: vi.fn() }
  const sidebarRight = { openTabIn: vi.fn() }
  ctx.provide('sidebarRight', sidebarRight as never)
  ctx.provide('sidebarRightTabs', tabs as never)
  ctx.provide('slots', slots as never)
  ctx.provide('locale', locale as never)
  ctx.provide('remote', { workspaceFiles, workspaceGit } as never)
  ctx.provide('remote.workspaceFiles', workspaceFiles as never)
  ctx.provide('remote.workspaceGit', workspaceGit as never)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  return { tabs, registered, dictionaries, fiber, sidebarRight }
}

describe('ui-sidebar-files apply', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('registers the type, its dictionaries, and the body and title seats under the type\'s id', async () => {
    const { tabs, registered, dictionaries } = await boot()
    const definition = tabs.get(FILES_KIND)
    expect(definition?.id).toBe(FILES_ID)
    expect(definition?.priority).toBe('builtin')
    expect(definition?.title('sidebar://files')).toBe('type.label')
    expect(definition?.guide?.map(entry => [entry.order, entry.title(), entry.description?.()]))
      .toEqual([[10, 'guide.title', 'guide.description']])
    // The Git Tree type registers alongside, offered after Files in the guide.
    const gitDef = tabs.get(GIT_KIND)
    expect(gitDef?.id).toBe(GIT_ID)
    expect(gitDef?.title('sidebar://git')).toBe('git.title')
    expect(gitDef?.guide?.map(entry => [entry.order, entry.title(), entry.description?.()]))
      .toEqual([[20, 'git.guide.title', 'git.guide.description']])
    expect(dictionaries.get('sidebarFiles')).toEqual({ en, es })
    // The seat key is the implementation's id, not the kind: an extension may
    // take the kind over, and the seat must still find this body.
    expect(registered.map(entry => [entry.name, entry.key, entry.locale, entry.component])).toEqual([
      ['sidebar.right.pane.tab', FILES_ID, 'sidebarFiles', FilesBody],
      ['sidebar.right.pane.tab.title', FILES_ID, undefined, FilesTitle],
      ['sidebar.right.pane.tab', GIT_ID, 'sidebarFiles', GitPanel],
      ['sidebar.right.pane.tab.title', GIT_ID, undefined, GitTitle],
      ['sidebar.right.overview.nav', undefined, 'sidebarFiles', ReviewRow],
      ['sidebar.right.overview.nav', undefined, 'sidebarFiles', FilesRow],
      ['sidebar.right.overview.nav', undefined, 'sidebarFiles', GitControlRow],
    ])
    expect(registered[0]?.store).toBeDefined()
    expect(typeof registered[0]?.inject).toBe('function')
    expect(registered[2]?.store).toBeDefined()
    expect(typeof registered[2]?.inject).toBe('function')
  })

  it('hands the Overview rows the per-session open and a totals read', async () => {
    const { registered, sidebarRight } = await boot()
    const row = registered.find(entry => entry.component === ReviewRow)
    const operations = (row?.inject as () => { openTab: (sessionId: string, kind: string) => void; readTotals: unknown })()
    operations.openTab('s-1', 'git-tree')
    expect(sidebarRight.openTabIn).toHaveBeenCalledWith('s-1', 'git-tree')
    expect(typeof operations.readTotals).toBe('function')
  })

  it('takes every registration back when the plugin is disposed', async () => {
    const { tabs, registered, dictionaries, fiber } = await boot()
    await fiber.dispose()
    expect(tabs.get(FILES_KIND)).toBeUndefined()
    expect(registered).toEqual([])
    expect(dictionaries.size).toBe(0)
  })
})
