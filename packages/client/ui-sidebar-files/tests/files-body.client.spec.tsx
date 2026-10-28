// @vitest-environment jsdom
/**
 * The body against a scripted listing.
 *
 * What is asserted is the reader's contract: the root lists itself on mount,
 * rows come out directories-first, a directory click asks for exactly that
 * level, a file click opens exactly that session-scoped `file:` address through
 * the owner, an `other` entry is shown but not clickable, the tree says when it
 * was cut or could not be read, and reload asks again for the expanded levels
 * only. The two pure helpers the rows are built from are checked on their own.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { makeTranslate, RemoteError } from '@eddym06/traceagent-client-test-runtime'
import type { RemoteFailure } from '@eddym06/traceagent-api-remotes/client'
import type { WorkspaceGitStatusKind } from '@eddym06/traceagent-api-workspace-git/types'
import { fileAddressFor } from '@eddym06/traceagent-util-workspace-path'
import {
  changedAncestorSet, deletedRows, failureLine, flattenTree, orderEntries, windowRange,
} from '../src/client/FilesBody.tsx'
import type { DirLevel, FilesTabState } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import type { GitOverlayData } from '../src/client/change-source.ts'
import { mountBody, ROOT, SESSION, TAB } from './mount.client.tsx'

const ROOT_LEVEL: DirLevel = {
  entries: [
    { name: 'README.md', type: 'file', size: 12 },
    { name: 'src', type: 'directory' },
    { name: '.env', type: 'file', size: 2 },
    { name: 'pipe', type: 'other' },
  ],
  truncated: false,
}

afterEach(() => { cleanup() })

/** Let a settled diff read reach React inside act. */
async function flushDiff(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0) }) })
}

/** Row labels in document order. */
function names(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[data-files-entry]')].map(li => li.getAttribute('data-files-path')!)
}

describe('FilesBody', () => {
  it('says so when the session has no workspace directory, and asks for nothing', () => {
    const { view, script } = mountBody(null)
    expect(view.container.querySelector('[data-files-state="no-workspace"]')?.textContent).toBe(en.noWorkspace)
    expect(script.list).not.toHaveBeenCalled()
  })

  it('lists the root on mount, heads it with its path split at the last segment, and draws directories first with dotfiles kept', async () => {
    const { view, script } = mountBody()
    expect(script.list).toHaveBeenCalledWith(SESSION, ROOT, expect.any(AbortSignal))
    expect(view.container.querySelector('[data-files-row="loading"]')).not.toBeNull()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    expect(view.container.querySelector('[data-files-state="tree"]')?.getAttribute('data-files-root')).toBe(ROOT)
    const path = view.container.querySelector('[data-files-path]')
    expect(path?.getAttribute('title')).toBe(ROOT)
    expect([...path?.querySelectorAll('span > span') ?? []].map(span => span.textContent)).toEqual(['/work/', 'app'])
    expect(names(view.container)).toEqual([`${ROOT}/src`, `${ROOT}/.env`, `${ROOT}/pipe`, `${ROOT}/README.md`])
    // Each file type resolves its own Material icon, served as an <img>.
    const envIcon = view.container.querySelector(`[data-files-path="${ROOT}/.env"] img`)?.getAttribute('data-material-icon')
    const readmeIcon = view.container.querySelector(`[data-files-path="${ROOT}/README.md"] img`)?.getAttribute('data-material-icon')
    expect(envIcon).toBe('tune')
    expect(readmeIcon).toBe('readme')
    expect(envIcon).not.toBe(readmeIcon)
  })

  it('heads a separator-only root by the root itself, since it has no final segment', async () => {
    const { view, script } = mountBody('/')
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    const path = view.container.querySelector('[data-files-path]')
    expect([...path?.querySelectorAll('span > span') ?? []].map(span => span.textContent)).toEqual(['/'])
    expect(names(view.container)).toEqual(['/src', '/.env', '/pipe', '/README.md'])
  })

  it('marks the root path clipped while its text is wider than its box, re-reading on resize', async () => {
    class FakeResizeObserver implements ResizeObserver {
      static latest: FakeResizeObserver | undefined
      readonly observe = vi.fn()
      readonly unobserve = vi.fn()
      readonly disconnect = vi.fn()
      constructor(private readonly callback: ResizeObserverCallback) {
        FakeResizeObserver.latest = this
      }

      fire(): void {
        this.callback([], this)
      }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    let boxWidth = 300
    const offsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 200 })
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => boxWidth })
    try {
      const { view, script } = mountBody()
      await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
      const path = view.container.querySelector<HTMLElement>('[data-files-path]')
      const text = path?.firstElementChild
      expect(path?.hasAttribute('data-files-path-clipped')).toBe(false)
      const observer = FakeResizeObserver.latest
      if (observer === undefined) throw new Error('expected the path to observe its size')
      expect(observer.observe).toHaveBeenCalledWith(path)
      expect(observer.observe).toHaveBeenCalledWith(text)

      boxWidth = 120
      act(() => { observer.fire() })
      expect(path?.hasAttribute('data-files-path-clipped')).toBe(true)

      boxWidth = 300
      act(() => { observer.fire() })
      expect(path?.hasAttribute('data-files-path-clipped')).toBe(false)
      view.unmount()
      expect(observer.disconnect).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
      for (const [name, descriptor] of [['offsetWidth', offsetWidth], ['clientWidth', clientWidth]] as const) {
        if (descriptor === undefined) Reflect.deleteProperty(HTMLElement.prototype, name)
        else Object.defineProperty(HTMLElement.prototype, name, descriptor)
      }
    }
  })

  it('a directory click lists that level once and marks it expanded; a second click collapses without asking again', async () => {
    const { view, script } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    const dir = view.container.querySelector(`[data-files-path="${ROOT}/src"] > button`)!
    act(() => { fireEvent.click(dir) })
    expect(script.list).toHaveBeenLastCalledWith(SESSION, `${ROOT}/src`, expect.any(AbortSignal))
    expect(dir.getAttribute('aria-expanded')).toBe('true')
    await act(() => script.settle({ ok: true, value: { entries: [{ name: 'a.ts', type: 'file' }], truncated: false } }))
    expect(names(view.container)).toContain(`${ROOT}/src/a.ts`)
    act(() => { fireEvent.click(dir) })
    expect(dir.getAttribute('aria-expanded')).toBe('false')
    expect(names(view.container)).not.toContain(`${ROOT}/src/a.ts`)
    act(() => { fireEvent.click(dir) })
    expect(names(view.container)).toContain(`${ROOT}/src/a.ts`)
    expect(script.list).toHaveBeenCalledTimes(2)
  })

  it('a file click opens its session-scoped file: address through the owner; an other entry offers no button', async () => {
    const { view, script, tabActions } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    fireEvent.click(view.container.querySelector(`[data-files-path="${ROOT}/README.md"] [data-files-open]`)!)
    // Every row sits under the tree's root, so the address is the path relative to it.
    expect(tabActions.openResource).toHaveBeenCalledWith(fileAddressFor(SESSION, ROOT, `${ROOT}/README.md`))
    expect(tabActions.openResource).toHaveBeenCalledWith('dsh-resource://file/session/s-test/README.md')
    const other = view.container.querySelector(`[data-files-path="${ROOT}/pipe"]`)!
    expect(other.querySelector('button')).toBeNull()
    expect(other.querySelector('[aria-disabled="true"]')?.getAttribute('title')).toBe(en['entry.other'])
  })

  it('marks a cut listing and an empty one', async () => {
    const { view, script } = mountBody()
    await act(() => script.settle({ ok: true, value: { entries: [{ name: 'd', type: 'directory' }], truncated: true } }))
    expect(view.container.querySelector('[data-files-row="truncated"]')?.textContent).toBe(en.truncated)
    act(() => { fireEvent.click(view.container.querySelector(`[data-files-path="${ROOT}/d"] > button`)!) })
    await act(() => script.settle({ ok: true, value: { entries: [], truncated: false } }))
    expect(view.container.querySelector('[data-files-row="empty"]')?.textContent).toBe(en.empty)
  })

  it('shows a failed level under its directory with the failure code', async () => {
    const { view, script } = mountBody()
    await act(() => script.settle({
      ok: false,
      error: new RemoteError('workspace-file/not-found', 'gone', { path: ROOT }),
    }))
    const failed = view.container.querySelector('[data-files-row="failed"]')
    expect(failed?.getAttribute('data-files-code')).toBe('workspace-file/not-found')
    expect(failed?.textContent).toBe(en['error.notFound'])
  })

  it('reload resets every level and lists the expanded ones again', async () => {
    const { view, script, controller, instance } = mountBody()
    const child = `${ROOT}/src`
    const collapsed = `${ROOT}/docs`
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => { fireEvent.click(view.container.querySelector(`[data-files-path="${child}"] > button`)!) })
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    // A level listed earlier and since collapsed is dropped, not re-fetched.
    act(() => { instance.actions.loaded(TAB, collapsed, ROOT_LEVEL) })
    script.list.mockClear()

    act(() => { fireEvent.click(view.container.querySelector('[data-files-reload]')!) })
    expect(script.list.mock.calls.map(call => call[1])).toEqual([ROOT, child])
    expect(script.list).toHaveBeenCalledWith(SESSION, ROOT, controller.signal)
    const state = instance.getSnapshot().byTab[TAB]!
    expect(state.expanded).toEqual([ROOT, child])
    expect(state.levels).toEqual({ [ROOT]: { kind: 'loading' }, [child]: { kind: 'loading' } })
    expect(view.container.querySelector('[data-files-reload]')?.getAttribute('aria-label')).toBe(en.reload)
  })

  it('an aborted record is forgotten and not seeded again while the body is still mounted', async () => {
    const { view, script, controller, instance } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => { controller.abort() })
    expect(instance.getSnapshot().byTab[TAB]).toBeUndefined()
    expect(view.container.querySelector('[data-files-state="tree"]')).toBeNull()
    expect(script.list).toHaveBeenCalledTimes(1)
  })

  it('mounts only the rows a measured viewport shows, and re-windows on scroll', async () => {
    const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
    const scrollTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTop')
    let scrolled = 0
    // A 56px-tall scroller shows two 28px rows; overscan keeps a handful more.
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 56 })
    Object.defineProperty(HTMLElement.prototype, 'scrollTop', { configurable: true, get: () => scrolled, set: (v: number) => { scrolled = v } })
    try {
      const many: DirLevel = {
        entries: Array.from({ length: 60 }, (_, i) => ({ name: `f${String(i).padStart(2, '0')}.ts`, type: 'file' as const })),
        truncated: false,
      }
      const { view, script } = mountBody()
      await act(() => script.settle({ ok: true, value: many }))
      const body = view.container.querySelector('[role="tree"]')!.parentElement as HTMLElement
      const shownAtTop = view.container.querySelectorAll('[data-files-entry]').length
      // Windowed: far fewer than 60 rows are in the DOM, and they start at the top.
      expect(shownAtTop).toBeGreaterThan(0)
      expect(shownAtTop).toBeLessThan(60)
      expect(view.container.querySelector(`[data-files-path="${ROOT}/f00.ts"]`)).not.toBeNull()
      expect(view.container.querySelector(`[data-files-path="${ROOT}/f50.ts"]`)).toBeNull()

      body.scrollTop = 28 * 50
      act(() => { fireEvent.scroll(body) })
      // After scrolling near the end, the far rows mount and the first ones drop.
      expect(view.container.querySelector(`[data-files-path="${ROOT}/f50.ts"]`)).not.toBeNull()
      expect(view.container.querySelector(`[data-files-path="${ROOT}/f00.ts"]`)).toBeNull()
    } finally {
      for (const [name, descriptor] of [['clientHeight', clientHeight], ['scrollTop', scrollTop]] as const) {
        if (descriptor === undefined) Reflect.deleteProperty(HTMLElement.prototype, name)
        else Object.defineProperty(HTMLElement.prototype, name, descriptor)
      }
    }
  })
})

describe('FilesBody Git overlay', () => {
  it('colours a changed file with its badge, dots a folder holding changes, and pulses a freshly-changed row', async () => {
    const { view, script, instance } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => {
      instance.actions.gitLoaded(TAB, true, { 'README.md': 'modified', 'src/a.ts': 'added' }, {})
      instance.actions.pulsed(TAB, `${ROOT}/README.md`, 1)
    })

    const readme = view.container.querySelector(`[data-files-path="${ROOT}/README.md"]`)!
    const readmeRow = readme.querySelector('[data-files-git="modified"]')!
    expect(readmeRow.querySelector('[class*="gitMark"]')?.textContent).toBe('M')
    expect(readmeRow.querySelector('[class*="pulseRing"]')).not.toBeNull()

    const src = view.container.querySelector(`[data-files-path="${ROOT}/src"] > button`)!
    expect(src.getAttribute('data-files-git-dir')).toBe('inside')
    expect(src.querySelector('[class*="gitDot"]')).not.toBeNull()

    const env = view.container.querySelector(`[data-files-path="${ROOT}/.env"]`)!
    expect(env.querySelector('[data-files-git]')).toBeNull()
    expect(env.querySelector('[class*="gitMark"]')).toBeNull()
  })

  it('badges a directory that is itself changed, without a plain dot', async () => {
    const { view, script, instance } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => { instance.actions.gitLoaded(TAB, true, { src: 'renamed' }, {}) })
    const src = view.container.querySelector(`[data-files-path="${ROOT}/src"] > button`)!
    expect(src.getAttribute('data-files-git-dir')).toBe('renamed')
    expect(src.querySelector('[class*="gitMark"]')?.textContent).toBe('R')
    expect(src.querySelector('[class*="gitDot"]')).toBeNull()
  })

  it('shows the measured line counts beside a changed file badge, and speaks them', async () => {
    const { view, script, instance } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => {
      instance.actions.gitLoaded(TAB, true, { 'README.md': 'modified' }, { 'README.md': { added: 3, removed: 1 } })
    })
    const t = makeTranslate(en)
    const counts = view.container.querySelector(`[data-files-path="${ROOT}/README.md"] [data-change-counts]`)!
    expect(counts.textContent).toBe('+3 −1')
    expect(counts.getAttribute('aria-label')).toBe(
      `${t('git.count.added', { count: 3 })}, ${t('git.count.removed', { count: 1 })}`,
    )
    // A path the source did not measure shows its badge alone.
    act(() => { instance.actions.gitLoaded(TAB, true, { 'README.md': 'modified', '.env': 'modified' }, {}) })
    expect(view.container.querySelector(`[data-files-path="${ROOT}/README.md"] [data-change-counts]`)).toBeNull()
  })

})

describe('FilesBody deleted section', () => {
  it('lists a deleted path under the tree with a D badge and its removed lines', async () => {
    const { view, script, instance } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => {
      instance.actions.gitLoaded(TAB, true, { 'docs/gone.txt': 'deleted' }, { 'docs/gone.txt': { removed: 4 } })
    })
    const t = makeTranslate(en)
    const section = view.container.querySelector('[data-files-deleted]')
    expect(section?.getAttribute('aria-label')).toBe(t('deleted.list'))
    expect(section?.textContent).toContain(t('deleted.heading'))
    const row = view.container.querySelector<HTMLElement>('[data-files-deleted-row]')
    expect(row?.getAttribute('data-files-path')).toBe('docs/gone.txt')
    expect(row?.getAttribute('role')).toBe('treeitem')
    expect(row?.querySelector('[class*="gitMark"]')?.textContent).toBe('D')
    const counts = row?.querySelector('[data-change-counts]')
    // An unmeasured side is absent rather than a zero: only the removal was measured.
    expect(counts?.textContent).toBe('−4')
    expect(counts?.getAttribute('aria-label')).toBe(t('git.count.removed', { count: 4 }))
    // The tree itself never reports a path that no longer exists.
    expect(view.container.querySelector('[data-files-entry="file"][data-files-path="docs/gone.txt"]')).toBeNull()
  })

  it('drops the row when the path stops being deleted, as an undo does', async () => {
    const { view, script, instance } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => { instance.actions.gitLoaded(TAB, true, { 'docs/gone.txt': 'deleted' }, {}) })
    expect(view.container.querySelector('[data-files-deleted-row]')).not.toBeNull()
    act(() => { instance.actions.gitLoaded(TAB, true, {}, {}) })
    expect(view.container.querySelector('[data-files-deleted]')).toBeNull()
  })

  it('opens a removed file diff from its badge', async () => {
    const { view, script, instance, gitDiff, tabActions } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => { instance.actions.gitLoaded(TAB, true, { 'docs/gone.txt': 'deleted' }, {}) })
    const badge = view.container.querySelector<HTMLElement>('[data-files-deleted-row] [data-files-diff-toggle]')!
    expect(badge.getAttribute('aria-label')).toBe(makeTranslate(en)('git.diff.showFor', { path: 'docs/gone.txt' }))
    fireEvent.click(badge)
    await flushDiff()
    expect(gitDiff).toHaveBeenLastCalledWith(SESSION, 'docs/gone.txt', expect.any(AbortSignal))
    expect(view.container.querySelector('[data-files-diff-path="docs/gone.txt"]')).not.toBeNull()
    expect(tabActions.openResource).not.toHaveBeenCalled()
    // Pressing it again closes the panel, like a file row's badge.
    fireEvent.click(view.container.querySelector<HTMLElement>('[data-files-deleted-row] [data-files-diff-toggle]')!)
    expect(view.container.querySelector('[data-files-diff]')).toBeNull()
  })
})

describe('deletedRows', () => {
  const overlay = (
    byPath: Record<string, WorkspaceGitStatusKind>,
    counts: Record<string, { added?: number; removed?: number }> = {},
    available = true,
  ) =>
    ({ loaded: true, available, byPath, counts })

  it('reports only deleted paths, in path order, with the name from the last segment and any counts', () => {
    const rows = deletedRows(overlay(
      { 'z/gone.ts': 'deleted', 'kept.ts': 'modified', 'a/gone.txt': 'deleted' },
      { 'a/gone.txt': { removed: 2 } },
    ))
    expect(rows.map(row => row.path)).toEqual(['a/gone.txt', 'z/gone.ts'])
    expect(rows.map(row => row.name)).toEqual(['gone.txt', 'gone.ts'])
    expect(rows[0]?.counts).toEqual({ removed: 2 })
    expect(rows[1]?.counts).toBeUndefined()
  })

  it('reports nothing when the source cannot describe the workspace', () => {
    expect(deletedRows(overlay({ 'a.txt': 'deleted' }, {}, false))).toEqual([])
  })
})

describe('FilesBody diff panel', () => {
  it('opens a changed file diff from its badge without opening the file, and closes it', async () => {
    const { view, script, instance, gitDiff, tabActions } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => { instance.actions.gitLoaded(TAB, true, { 'README.md': 'modified' }, {}) })
    const t = makeTranslate(en)
    const badge = view.container.querySelector(`[data-files-path="${ROOT}/README.md"] [data-files-diff-toggle]`)!
    expect(badge.getAttribute('aria-label')).toBe(t('git.diff.showFor', { path: 'README.md' }))
    expect(badge.getAttribute('aria-pressed')).toBe('false')
    act(() => { fireEvent.click(badge) })
    expect(tabActions.openResource).not.toHaveBeenCalled()
    expect(gitDiff).toHaveBeenCalledWith(SESSION, 'README.md', expect.any(AbortSignal))
    expect(view.container.querySelector('[data-files-diff-path="README.md"]')).not.toBeNull()
    expect(view.container.querySelector('[data-git-diff="loading"]')).not.toBeNull()
    await flushDiff()
    expect(view.container.querySelector('[data-git-diff="text"]')).not.toBeNull()
    expect(view.container.querySelectorAll('[data-diff-line]').length).toBeGreaterThan(0)
    expect(badge.getAttribute('aria-pressed')).toBe('true')
    expect(badge.getAttribute('aria-label')).toBe(t('git.diff.hideFor', { path: 'README.md' }))
    act(() => { fireEvent.click(view.container.querySelector('[data-files-diff-close]')!) })
    expect(view.container.querySelector('[data-files-diff]')).toBeNull()
    expect(badge.getAttribute('aria-pressed')).toBe('false')
  })

  it('closes the panel when the same badge is clicked again', async () => {
    const { view, script, instance, gitDiff } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => { instance.actions.gitLoaded(TAB, true, { 'README.md': 'modified' }, {}) })
    const badge = view.container.querySelector(`[data-files-path="${ROOT}/README.md"] [data-files-diff-toggle]`)!
    act(() => { fireEvent.click(badge) })
    await flushDiff()
    act(() => { fireEvent.click(badge) })
    expect(view.container.querySelector('[data-files-diff]')).toBeNull()
    expect(gitDiff).toHaveBeenCalledTimes(1)
  })

  it('switches the panel to another changed file', async () => {
    const { view, script, instance, gitDiff } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => { instance.actions.gitLoaded(TAB, true, { 'README.md': 'modified', '.env': 'modified' }, {}) })
    act(() => { fireEvent.click(view.container.querySelector(`[data-files-path="${ROOT}/README.md"] [data-files-diff-toggle]`)!) })
    await flushDiff()
    act(() => { fireEvent.click(view.container.querySelector(`[data-files-path="${ROOT}/.env"] [data-files-diff-toggle]`)!) })
    expect(gitDiff).toHaveBeenLastCalledWith(SESSION, '.env', expect.any(AbortSignal))
    expect(view.container.querySelector('[data-files-diff-path=".env"]')).not.toBeNull()
    await flushDiff()
    expect(view.container.querySelector('[data-files-diff-path=".env"]')).not.toBeNull()
  })

  it('shows a failed read and clears the panel when the path stops being changed', async () => {
    const error = new RemoteError('workspace-git/unavailable', 'no repo', {})
    const { view, script, instance, gitDiff } = mountBody()
    gitDiff.mockResolvedValue({ ok: false, error })
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    act(() => { instance.actions.gitLoaded(TAB, true, { 'README.md': 'modified' }, {}) })
    act(() => { fireEvent.click(view.container.querySelector(`[data-files-path="${ROOT}/README.md"] [data-files-diff-toggle]`)!) })
    await flushDiff()
    expect(view.container.querySelector('[data-git-diff="failed"]')?.textContent).toBe(en['git.diff.failed'])
    act(() => { instance.actions.gitLoaded(TAB, true, {}, {}) })
    expect(view.container.querySelector('[data-files-diff]')).toBeNull()
  })
})

describe('orderEntries', () => {
  it('puts directories first and orders each group by name, numbers included', () => {
    const ordered = orderEntries([
      { name: 'file10.txt', type: 'file' },
      { name: 'zeta', type: 'directory' },
      { name: 'file2.txt', type: 'file' },
      { name: '.env', type: 'file' },
      { name: 'Alpha', type: 'directory' },
      { name: 'sock', type: 'other' },
    ])
    expect(ordered.map(entry => entry.name)).toEqual(['Alpha', 'zeta', '.env', 'file2.txt', 'file10.txt', 'sock'])
  })

  it('leaves the endpoint\'s array untouched', () => {
    const entries = [{ name: 'b', type: 'file' as const }, { name: 'a', type: 'file' as const }]
    orderEntries(entries)
    expect(entries.map(entry => entry.name)).toEqual(['b', 'a'])
  })
})

describe('failureLine', () => {
  const t = makeTranslate(en)

  it('names each directory failure', () => {
    expect(failureLine(t, new RemoteError('workspace-file/not-found', 'x', { path: 'p' }))).toBe(en['error.notFound'])
    expect(failureLine(t, new RemoteError('workspace-file/outside-workspace', 'x', { path: 'p' })))
      .toBe(en['error.outsideWorkspace'])
    expect(failureLine(t, new RemoteError('workspace-file/not-directory', 'x', { path: 'p', kind: 'file' })))
      .toBe(en['error.notDirectory'])
  })

  it('carries an unclassified failure\'s own message', () => {
    const failure = { code: 'remote/transport', message: 'socket closed' } as unknown as RemoteFailure
    expect(failureLine(t, failure)).toBe('Read failed: socket closed')
  })
})

/** A tree state with the given levels and expanded set, and no Git or pulses. */
function tabState(over: Partial<FilesTabState>): FilesTabState {
  return {
    root: '/w',
    levels: {},
    expanded: ['/w'],
    git: { loaded: false, available: false, byPath: {}, counts: {} },
    diff: null,
    pulses: {},
    ...over,
  }
}

describe('flattenTree', () => {
  it('stands a loading note in for a level not yet settled, at the root', () => {
    const rows = flattenTree(tabState({}))
    expect(rows).toEqual([{ kind: 'note', key: '/w\u0000loading', depth: 0, path: '/w', note: 'loading' }])
  })

  it('carries a failed level\'s failure on its note', () => {
    const failure = new RemoteError('workspace-file/not-found', 'gone', { path: '/w' })
    const rows = flattenTree(tabState({ levels: { '/w': { kind: 'failed', failure } } }))
    expect(rows).toEqual([{ kind: 'note', key: '/w\u0000failed', depth: 0, path: '/w', note: 'failed', failure }])
  })

  it('marks an empty level, and a cut one after its entries', () => {
    const empty = flattenTree(tabState({ levels: { '/w': { kind: 'ready', level: { entries: [], truncated: false } } } }))
    expect(empty.map(row => row.kind === 'note' ? row.note : row.path)).toEqual(['empty'])
    const cut = flattenTree(tabState({
      levels: { '/w': { kind: 'ready', level: { entries: [{ name: 'a', type: 'file' }], truncated: true } } },
    }))
    expect(cut.map(row => row.kind === 'note' ? row.note : row.path)).toEqual(['/w/a', 'truncated'])
  })

  it('orders directories first and descends only into expanded ones', () => {
    const rows = flattenTree(tabState({
      expanded: ['/w', '/w/src'],
      levels: {
        '/w': { kind: 'ready', level: { entries: [{ name: 'z.ts', type: 'file' }, { name: 'src', type: 'directory' }, { name: 'docs', type: 'directory' }], truncated: false } },
        '/w/src': { kind: 'ready', level: { entries: [{ name: 'a.ts', type: 'file' }], truncated: false } },
      },
    }))
    // docs is a directory but collapsed, so it contributes no children and no
    // loading note; src is expanded, so its one child follows it, indented.
    expect(rows.map(row => ({ path: row.path, depth: row.depth, kind: row.kind === 'entry' ? row.entry.type : row.note }))).toEqual([
      { path: '/w/docs', depth: 0, kind: 'directory' },
      { path: '/w/src', depth: 0, kind: 'directory' },
      { path: '/w/src/a.ts', depth: 1, kind: 'file' },
      { path: '/w/z.ts', depth: 0, kind: 'file' },
    ])
    expect(rows.find(row => row.path === '/w/src')).toMatchObject({ kind: 'entry', expanded: true })
  })
})

describe('changedAncestorSet', () => {
  it('is empty when nothing changed', () => {
    expect([...changedAncestorSet({})]).toEqual([])
  })

  it('holds every directory above a change, the root included, without repeats', () => {
    const set = changedAncestorSet({ 'a/b/c.ts': 'modified', 'a/b/d.ts': 'added', 'top.ts': 'untracked' })
    // a/b is shared, so the second path stops as soon as it is already recorded.
    expect([...set].sort()).toEqual(['', 'a', 'a/b'])
  })
})

describe('windowRange', () => {
  it('draws every row when the viewport is unmeasured or empty', () => {
    expect(windowRange(0, 0, 28, 5, 8)).toEqual({ start: 0, end: 5 })
    expect(windowRange(120, 400, 28, 0, 8)).toEqual({ start: 0, end: 0 })
  })

  it('draws only the rows in view plus overscan once measured', () => {
    // 400px tall, rows 28px: ~15 rows fit; scrolled to 1400px (row 50).
    const { start, end } = windowRange(1400, 400, 28, 1000, 8)
    expect(start).toBe(50 - 8)
    expect(end).toBe(Math.ceil(1800 / 28) + 8)
    expect(start).toBeGreaterThan(0)
    expect(end).toBeLessThan(1000)
  })
})

describe('FilesBody changed files', () => {
  const CHANGED: GitOverlayData = {
    available: true,
    byPath: { 'src/b.ts': 'modified', 'a.txt': 'added', 'gone.txt': 'deleted' },
    counts: { 'src/b.ts': { added: 4, removed: 1 } },
  }

  it('lists the edited files above the tree in path order, with their counts, leaving deleted ones to their own list', async () => {
    const { view, script } = mountBody(ROOT, CHANGED)
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    const rows = [...view.container.querySelectorAll('[data-files-change]')]
    expect(rows.map(row => row.getAttribute('data-files-change'))).toEqual(['a.txt', 'src/b.ts'])
    expect(rows[1]?.textContent).toContain('+4')
    expect(rows[1]?.textContent).toContain('−1')
    expect(view.container.querySelector('[data-files-changes]')?.textContent).toContain('2')
  })

  it('opens the whole diff of a file from its row, and closes it from the same row', async () => {
    const { view, script, gitDiff } = mountBody(ROOT, CHANGED)
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    const row = view.container.querySelector<HTMLElement>('[data-files-change="src/b.ts"] button')!
    await act(async () => { fireEvent.click(row) })
    expect(gitDiff).toHaveBeenCalledWith(SESSION, 'src/b.ts', expect.anything())
    expect(view.container.querySelector('[data-files-diff-path="src/b.ts"]')).not.toBeNull()
    expect(view.container.querySelector('[data-files-diff-open]')).not.toBeNull()
    await act(async () => { fireEvent.click(row) })
    expect(view.container.querySelector('[data-files-diff]')).toBeNull()
  })

  it('shows no changes section when nothing was edited', async () => {
    const { view, script } = mountBody()
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    expect(view.container.querySelector('[data-files-changes]')).toBeNull()
  })

  it('lands on the first edited file with its diff open when opened for review', async () => {
    const { view, script, gitDiff } = mountBody(ROOT, CHANGED, { review: true })
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    await waitFor(() => { expect(view.container.querySelector('[data-files-diff-path="a.txt"]')).not.toBeNull() })
    expect(gitDiff).toHaveBeenCalledTimes(1)
  })

  it('does not open a diff on a plain open', async () => {
    const { view, script } = mountBody(ROOT, CHANGED)
    await act(() => script.settle({ ok: true, value: ROOT_LEVEL }))
    expect(view.container.querySelector('[data-files-diff]')).toBeNull()
  })
})
