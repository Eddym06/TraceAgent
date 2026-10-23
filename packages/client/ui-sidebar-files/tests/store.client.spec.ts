/**
 * The tree's write set, one tab at a time.
 *
 * Two facts here are load-bearing for the body: a collapsed level keeps what it
 * loaded (reopening draws at once), and `reset` clears levels while keeping the
 * expanded set, which is what lets the reload gesture know which levels to ask
 * for again.
 */
import { describe, expect, it } from 'vitest'
import { RemoteError } from '@eddym06/traceagent-client-test-runtime'
import { createFilesStore } from '../src/client/store.ts'
import type { DirLevel } from '../src/client/store.ts'
import type { WorkspaceGitDiff } from '@eddym06/traceagent-api-workspace-git/types'
import type { TabId } from '@eddym06/traceagent-client-ui-dockkit'

const ROOT = '/work/app'
const TAB = 'tab-1' as TabId

const LEVEL: DirLevel = {
  entries: [{ name: 'src', type: 'directory' }, { name: 'README.md', type: 'file', size: 12 }],
  truncated: false,
}

const DIFF: WorkspaceGitDiff = {
  available: true,
  path: 'src/a.ts',
  kind: 'text',
  patch: '@@ -1 +1 @@\n-old\n+new\n',
  added: 1,
  removed: 1,
  truncated: false,
}

/** A freshly started tab's Git overlay, closed diff, and pulse map. */
const FRESH = { git: { loaded: false, available: false, byPath: {}, counts: {} }, diff: null, pulses: {} }

describe('createFilesStore', () => {
  it('mints an independent instance per call', () => {
    const first = createFilesStore().create()
    const second = createFilesStore().create()
    first.actions.start(TAB, ROOT)
    expect(second.getSnapshot().byTab[TAB]).toBeUndefined()
  })

  it('seeds a tab at its root with the root expanded and nothing loaded', () => {
    const store = createFilesStore().create()
    const { actions } = store
    const getSnapshot = (): ReturnType<typeof store.getSnapshot> => store.getSnapshot()
    actions.start(TAB, ROOT)
    expect(getSnapshot().byTab[TAB]).toEqual({ root: ROOT, levels: {}, expanded: [ROOT], ...FRESH })
  })

  it('walks one level through loading, ready, and failed', () => {
    const store = createFilesStore().create()
    const { actions } = store
    const getSnapshot = (): ReturnType<typeof store.getSnapshot> => store.getSnapshot()
    actions.start(TAB, ROOT)
    actions.loading(TAB, ROOT)
    expect(getSnapshot().byTab[TAB]!.levels[ROOT]).toEqual({ kind: 'loading' })
    actions.loaded(TAB, ROOT, LEVEL)
    expect(getSnapshot().byTab[TAB]!.levels[ROOT]).toEqual({ kind: 'ready', level: LEVEL })
    const failure = new RemoteError('workspace-file/not-found', 'gone', { path: ROOT })
    actions.failed(TAB, ROOT, failure)
    expect(getSnapshot().byTab[TAB]!.levels[ROOT]).toEqual({ kind: 'failed', failure })
  })

  it('toggles a directory in and out of the expanded set without touching its level', () => {
    const store = createFilesStore().create()
    const { actions } = store
    const getSnapshot = (): ReturnType<typeof store.getSnapshot> => store.getSnapshot()
    const child = `${ROOT}/src`
    actions.start(TAB, ROOT)
    actions.loaded(TAB, child, LEVEL)
    actions.toggled(TAB, child)
    expect(getSnapshot().byTab[TAB]!.expanded).toEqual([ROOT, child])
    actions.toggled(TAB, child)
    expect(getSnapshot().byTab[TAB]!.expanded).toEqual([ROOT])
    // Collapsing keeps the listing, so reopening draws without another fetch.
    expect(getSnapshot().byTab[TAB]!.levels[child]).toEqual({ kind: 'ready', level: LEVEL })
  })

  it('reset drops every level and keeps the expanded set', () => {
    const store = createFilesStore().create()
    const { actions } = store
    const getSnapshot = (): ReturnType<typeof store.getSnapshot> => store.getSnapshot()
    const child = `${ROOT}/src`
    actions.start(TAB, ROOT)
    actions.loaded(TAB, ROOT, LEVEL)
    actions.toggled(TAB, child)
    actions.loaded(TAB, child, LEVEL)
    actions.reset(TAB)
    expect(getSnapshot().byTab[TAB]).toEqual({ root: ROOT, levels: {}, expanded: [ROOT, child], ...FRESH })
  })

  it('records the change overlay with its measured counts and keeps it across a reset', () => {
    const store = createFilesStore().create()
    const { actions } = store
    const getSnapshot = (): ReturnType<typeof store.getSnapshot> => store.getSnapshot()
    actions.start(TAB, ROOT)
    actions.gitLoaded(
      TAB, true,
      { 'src/a.ts': 'modified', 'new.ts': 'untracked' },
      { 'src/a.ts': { added: 3, removed: 1 } },
    )
    expect(getSnapshot().byTab[TAB]!.git).toEqual({
      loaded: true,
      available: true,
      byPath: { 'src/a.ts': 'modified', 'new.ts': 'untracked' },
      counts: { 'src/a.ts': { added: 3, removed: 1 } },
    })
    actions.reset(TAB)
    expect(getSnapshot().byTab[TAB]!.git.byPath).toEqual({ 'src/a.ts': 'modified', 'new.ts': 'untracked' })
    expect(getSnapshot().byTab[TAB]!.git.counts).toEqual({ 'src/a.ts': { added: 3, removed: 1 } })
  })

  it('opens, settles, fails, and closes one file diff', () => {
    const store = createFilesStore().create()
    const { actions } = store
    const getSnapshot = (): ReturnType<typeof store.getSnapshot> => store.getSnapshot()
    actions.start(TAB, ROOT)
    actions.diffOpened(TAB, 'src/a.ts')
    expect(getSnapshot().byTab[TAB]!.diff).toEqual({ path: 'src/a.ts', busy: true, result: null })
    // A settlement for a path the reader left is dropped.
    actions.diffLoaded(TAB, 'src/other.ts', DIFF)
    expect(getSnapshot().byTab[TAB]!.diff).toEqual({ path: 'src/a.ts', busy: true, result: null })
    actions.diffLoaded(TAB, 'src/a.ts', DIFF)
    expect(getSnapshot().byTab[TAB]!.diff).toEqual({ path: 'src/a.ts', busy: false, result: DIFF })
    actions.diffOpened(TAB, 'src/b.ts')
    actions.diffFailed(TAB, 'src/a.ts')
    expect(getSnapshot().byTab[TAB]!.diff).toEqual({ path: 'src/b.ts', busy: true, result: null })
    actions.diffFailed(TAB, 'src/b.ts')
    expect(getSnapshot().byTab[TAB]!.diff).toEqual({ path: 'src/b.ts', busy: false, result: null })
    actions.diffClosed(TAB)
    expect(getSnapshot().byTab[TAB]!.diff).toBeNull()
  })

  it('keeps an open diff while its path is changed and drops it when it is not', () => {
    const store = createFilesStore().create()
    const { actions } = store
    const getSnapshot = (): ReturnType<typeof store.getSnapshot> => store.getSnapshot()
    actions.start(TAB, ROOT)
    actions.gitLoaded(TAB, true, { 'src/a.ts': 'modified' }, {})
    expect(getSnapshot().byTab[TAB]!.diff).toBeNull()
    actions.diffOpened(TAB, 'src/a.ts')
    actions.diffLoaded(TAB, 'src/a.ts', DIFF)
    actions.gitLoaded(TAB, true, { 'src/a.ts': 'modified' }, {})
    expect(getSnapshot().byTab[TAB]!.diff).toEqual({ path: 'src/a.ts', busy: false, result: DIFF })
    actions.gitLoaded(TAB, true, { 'src/b.ts': 'modified' }, {})
    expect(getSnapshot().byTab[TAB]!.diff).toBeNull()
  })

  it('marks a path with a monotonic pulse tick', () => {
    const store = createFilesStore().create()
    const { actions } = store
    const getSnapshot = (): ReturnType<typeof store.getSnapshot> => store.getSnapshot()
    actions.start(TAB, ROOT)
    actions.pulsed(TAB, `${ROOT}/src/a.ts`, 1)
    actions.pulsed(TAB, `${ROOT}/src/a.ts`, 2)
    expect(getSnapshot().byTab[TAB]!.pulses).toEqual({ [`${ROOT}/src/a.ts`]: 2 })
  })

  it('refuses to write a level for a tab that was never started', () => {
    const { actions } = createFilesStore().create()
    expect(() => { actions.loading('tab-nowhere' as TabId, ROOT) }).toThrow('no tree for tab "tab-nowhere"')
  })

  it('forget removes exactly the tab that went away', () => {
    const store = createFilesStore().create()
    const { actions } = store
    const getSnapshot = (): ReturnType<typeof store.getSnapshot> => store.getSnapshot()
    actions.start(TAB, ROOT)
    actions.start('tab-2' as TabId, ROOT)
    actions.forget(TAB)
    expect(Object.keys(getSnapshot().byTab)).toEqual(['tab-2'])
  })
})
