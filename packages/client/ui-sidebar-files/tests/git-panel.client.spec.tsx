// @vitest-environment jsdom
/**
 * The Git Tree (Source Control) panel and its store and face: the reader's
 * contract (branch header, staged/changes split, commit box, per-row and
 * section actions), the operations wired to the Remote, and the store's writes.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { diffLines } from '../src/client/DiffView.tsx'
import { baseName, dirName, isStaged, isUnstaged } from '../src/client/GitPanel.tsx'
import { gitDefinition } from '../src/client/git-definition.tsx'
import { GitTitle } from '../src/client/GitTitle.tsx'
import { createGitStore } from '../src/client/git-store.ts'
import { en } from '../src/client/locales.ts'
import { branchOf, entryOf, mountGit, ROOT, statusOf, TAB } from './git-mount.client.tsx'

afterEach(() => { cleanup() })

/** Flush pending async work (settled Remote mocks, feed turns) inside act. */
async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0) }) })
}

describe('GitPanel pure helpers', () => {
  it('splits staged from worktree changes and untracked', () => {
    expect(isStaged(entryOf('a', 'M', ' ', 'modified'))).toBe(true)
    expect(isStaged(entryOf('a', ' ', 'M', 'modified'))).toBe(false)
    expect(isStaged(entryOf('a', '?', '?', 'untracked'))).toBe(false)
    expect(isUnstaged(entryOf('a', 'M', ' ', 'modified'))).toBe(false)
    expect(isUnstaged(entryOf('a', 'M', 'M', 'modified'))).toBe(true)
    expect(isUnstaged(entryOf('a', '?', '?', 'untracked'))).toBe(true)
  })

  it('names the file and its directory', () => {
    expect(baseName('src/app/main.ts')).toBe('main.ts')
    expect(baseName('top.ts')).toBe('top.ts')
    expect(dirName('src/app/main.ts')).toBe('src/app')
    expect(dirName('top.ts')).toBe('')
  })

  it('classifies each line of a unified patch', () => {
    const patch = 'diff --git a/f b/f\nindex 1..2\n--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n context\n-old\n+new\n'
    expect(diffLines(patch).map(line => line.kind)).toEqual(['meta', 'meta', 'meta', 'meta', 'hunk', 'context', 'del', 'add'])
    // A patch with no trailing newline keeps its last line.
    expect(diffLines('a\n+b').map(line => line.kind)).toEqual(['context', 'add'])
  })

  it('numbers both sides of each body line and restarts at every hunk', () => {
    const patch = [
      'diff --git a/f b/f',
      '--- a/f',
      '+++ b/f',
      '@@ -3,3 +3,4 @@',
      ' three',
      '-four',
      '+FOUR',
      '+and a half',
      ' five',
      '@@ -20,2 +21,1 @@',
      ' twenty',
      '-twenty one',
      '',
    ].join('\n')
    expect(diffLines(patch).map(({ kind, oldLine, newLine }) => [kind, oldLine, newLine])).toEqual([
      ['meta', undefined, undefined],
      ['meta', undefined, undefined],
      ['meta', undefined, undefined],
      ['hunk', undefined, undefined],
      ['context', 3, 3],
      ['del', 4, undefined],
      ['add', undefined, 4],
      ['add', undefined, 5],
      ['context', 5, 6],
      ['hunk', undefined, undefined],
      ['context', 20, 21],
      ['del', 21, undefined],
    ])
    // A header the patch format never writes leaves the counters alone.
    expect(diffLines('@@ nonsense @@\n+x').map(line => line.newLine)).toEqual([undefined, undefined])
    // Outside a hunk the lines still classify, they just have no number to show.
    expect(diffLines('-gone\n context\n+new').map(({ kind, oldLine, newLine }) => [kind, oldLine, newLine]))
      .toEqual([['del', undefined, undefined], ['context', undefined, undefined], ['add', undefined, undefined]])
  })
})

describe('git store', () => {
  it('throws when an action names a tab it never seeded', () => {
    const store = createGitStore().create()
    expect(() => { store.actions.setMessage(TAB, 'x') }).toThrow(/no Git view/)
  })

  it('records status, message, busy, notice, and forgets', () => {
    const store = createGitStore().create()
    store.actions.start(TAB)
    store.actions.loaded(TAB, { available: true, mode: 'git', counts: {}, root: ROOT, branch: branchOf(), entries: [entryOf('a', 'M', ' ', 'modified')], truncated: true })
    store.actions.setMessage(TAB, 'hi')
    store.actions.setBusy(TAB, true)
    store.actions.setNotice(TAB, { kind: 'info', key: 'git.notice.pushed' })
    const tab = store.getSnapshot().byTab[TAB]!
    expect(tab).toMatchObject({ loaded: true, available: true, message: 'hi', busy: true, truncated: true })
    expect(tab.notice).toEqual({ kind: 'info', key: 'git.notice.pushed' })
    store.actions.setNotice(TAB, null)
    expect(store.getSnapshot().byTab[TAB]!.notice).toBeNull()
    store.actions.forget(TAB)
    expect(store.getSnapshot().byTab[TAB]).toBeUndefined()
  })

  it('tracks the selected diff and the discard confirmation', () => {
    const store = createGitStore().create()
    store.actions.start(TAB)
    store.actions.select(TAB, 'a.ts')
    expect(store.getSnapshot().byTab[TAB]).toMatchObject({ selected: 'a.ts', diff: null, diffBusy: true })
    store.actions.diffLoaded(TAB, { available: true, path: 'a.ts', kind: 'text', patch: 'x', added: 1, removed: 0, truncated: false })
    expect(store.getSnapshot().byTab[TAB]!.diffBusy).toBe(false)
    expect(store.getSnapshot().byTab[TAB]!.diff?.patch).toBe('x')
    store.actions.confirmDiscard(TAB, 'a.ts')
    expect(store.getSnapshot().byTab[TAB]!.confirmingDiscard).toBe('a.ts')
    // Selecting again clears the pending confirmation and the loaded diff.
    store.actions.select(TAB, null)
    expect(store.getSnapshot().byTab[TAB]).toMatchObject({ selected: null, diffBusy: false, confirmingDiscard: null })
  })
})

describe('GitPanel', () => {
  it('says so when the session has no workspace', () => {
    const { view, remote } = mountGit(null)
    expect(view.container.querySelector('[data-git-state="no-workspace"]')?.textContent).toBe(en.noWorkspace)
    expect(remote.status).not.toHaveBeenCalled()
  })

  it('shows loading, then the ready view with the branch and its counts', async () => {
    const { view } = mountGit(ROOT, (remote) => {
      remote.branch.mockResolvedValue({ ok: true, value: branchOf({ ahead: 2, behind: 1, upstream: 'origin/main' }) })
    })
    expect(view.container.querySelector('[data-git-state="loading"]')).not.toBeNull()
    await flush()
    expect(view.container.querySelector('[data-git-state="ready"]')).not.toBeNull()
    expect(view.container.querySelector('[class*="branchName"]')?.textContent).toBe('main')
    expect(view.container.querySelector('[data-git-count="ahead"]')?.textContent).toContain('2')
    expect(view.container.querySelector('[data-git-count="behind"]')?.textContent).toContain('1')
  })

  it('reports a workspace that is not a repository', async () => {
    const { view } = mountGit(ROOT, (remote) => {
      remote.status.mockResolvedValue({ ok: true, value: { available: false, entries: [], truncated: false } })
      remote.branch.mockResolvedValue({ ok: true, value: { available: false, ahead: 0, behind: 0 } })
    })
    await flush()
    expect(view.container.querySelector('[data-git-state="unavailable"]')?.textContent).toBe(en['git.unavailable'])
  })

  it('shows the clean line when there are no changes', async () => {
    const { view } = mountGit()
    await flush()
    expect(view.container.querySelector('[data-git-row="clean"]')?.textContent).toBe(en['git.clean'])
  })

  it('splits staged and changed files, and marks each with its letter', async () => {
    const { view } = mountGit(ROOT, (remote) => {
      remote.status.mockResolvedValue({ ok: true, value: statusOf([
        entryOf('staged.ts', 'M', ' ', 'modified'),
        entryOf('fresh.ts', '?', '?', 'untracked'),
        entryOf('lib/gone.ts', ' ', 'D', 'deleted'),
      ]) })
    })
    await flush()
    expect(view.container.querySelector('[data-git-section="staged"]')).not.toBeNull()
    expect(view.container.querySelector('[data-git-section="changes"]')).not.toBeNull()
    expect(view.container.querySelector('[data-git-path="staged.ts"] [class*="mark"]')?.textContent).toBe('M')
    expect(view.container.querySelector('[data-git-path="fresh.ts"] [class*="mark"]')?.textContent).toBe('U')
    // A nested path shows its directory dimmed beside the name.
    expect(view.container.querySelector('[data-git-path="lib/gone.ts"] [class*="dir"]')?.textContent).toBe('lib')
    // The staged section holds staged.ts; the changes section holds the rest.
    const staged = view.container.querySelector('[data-git-section="staged"]')!
    expect(staged.querySelector('[data-git-path="staged.ts"]')).not.toBeNull()
    expect(staged.querySelector('[data-git-path="fresh.ts"]')).toBeNull()
  })

  it('stages a change and shows its diff inline when the row is clicked', async () => {
    const { view, remote } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('fresh.ts', '?', '?', 'untracked')]) })
    })
    await flush()
    fireEvent.click(view.container.querySelector('[data-git-path="fresh.ts"] [data-git-action="primary"]')!)
    expect(remote.apply).toHaveBeenCalledWith('s-test', 'stage', ['fresh.ts'], expect.any(AbortSignal))
    await flush()

    fireEvent.click(view.container.querySelector('[data-git-path="fresh.ts"] button[aria-expanded]')!)
    expect(remote.diff).toHaveBeenCalledWith('s-test', 'fresh.ts', expect.any(AbortSignal))
    // While the diff loads, a loading line shows in its place.
    expect(view.container.querySelector('[data-git-diff="loading"]')).not.toBeNull()
    await flush()
    const diff = view.container.querySelector('[data-git-diff="text"]')
    expect(diff).not.toBeNull()
    expect(diff?.querySelector('[data-diff-line="add"]')?.textContent).toBe('+new')
    expect(diff?.querySelector('[data-diff-line="del"]')?.textContent).toBe('-old')
    // The gutter numbers each side of the file; a hunk header has no line of its own.
    expect([...diff!.querySelectorAll('[data-line-number="old"]')].map(node => node.textContent)).toEqual(['', '1', ''])
    expect([...diff!.querySelectorAll('[data-line-number="new"]')].map(node => node.textContent)).toEqual(['', '', '1'])
    // Clicking the row again closes the diff.
    fireEvent.click(view.container.querySelector('[data-git-path="fresh.ts"] button[aria-expanded]')!)
    expect(view.container.querySelector('[data-git-diff]')).toBeNull()
  })

  it('discards a change only after an inline confirmation', async () => {
    const { view, remote } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('junk.ts', ' ', 'M', 'modified')]) })
    })
    await flush()
    // Arming shows confirm/cancel; cancelling does not discard.
    fireEvent.click(view.container.querySelector('[data-git-path="junk.ts"] [data-git-action="discard"]')!)
    expect(view.container.querySelector('[data-git-path="junk.ts"] [data-git-action="discard-cancel"]')).not.toBeNull()
    fireEvent.click(view.container.querySelector('[data-git-path="junk.ts"] [data-git-action="discard-cancel"]')!)
    expect(remote.apply).not.toHaveBeenCalled()
    // Arming again and confirming discards.
    fireEvent.click(view.container.querySelector('[data-git-path="junk.ts"] [data-git-action="discard"]')!)
    fireEvent.click(view.container.querySelector('[data-git-path="junk.ts"] [data-git-action="discard-confirm"]')!)
    expect(remote.apply).toHaveBeenCalledWith('s-test', 'discard', ['junk.ts'], expect.any(AbortSignal))
  })

  it('shows a message when a file has a binary or missing diff', async () => {
    const { view } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('blob.bin', ' ', 'M', 'modified')]) })
      r.diff.mockResolvedValue({ ok: true, value: { available: true, path: 'blob.bin', kind: 'binary', patch: '', added: 0, removed: 0, truncated: false } })
    })
    await flush()
    fireEvent.click(view.container.querySelector('[data-git-path="blob.bin"] button[aria-expanded]')!)
    await flush()
    expect(view.container.querySelector('[data-git-diff="binary"]')?.textContent).toBe(en['git.diff.binary'])
  })

  it('shows an empty-diff message when the patch is empty', async () => {
    const { view } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('same.ts', ' ', 'M', 'modified')]) })
      r.diff.mockResolvedValue({ ok: true, value: { available: true, path: 'same.ts', kind: 'text', patch: '', added: 0, removed: 0, truncated: false } })
    })
    await flush()
    fireEvent.click(view.container.querySelector('[data-git-path="same.ts"] button[aria-expanded]')!)
    await flush()
    expect(view.container.querySelector('[data-git-diff="empty"]')?.textContent).toBe(en['git.diff.empty'])
  })

  it('marks a truncated diff', async () => {
    const { view } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('big.ts', ' ', 'M', 'modified')]) })
      r.diff.mockResolvedValue({ ok: true, value: { available: true, path: 'big.ts', kind: 'text', patch: '@@ -1 +1 @@\n+x\n', added: 1, removed: 0, truncated: true } })
    })
    await flush()
    fireEvent.click(view.container.querySelector('[data-git-path="big.ts"] button[aria-expanded]')!)
    await flush()
    const meta = [...view.container.querySelectorAll('[data-diff-line="meta"]')].map(node => node.textContent)
    expect(meta).toContain(en.truncated)
  })

  it('reports a diff that could not be read', async () => {
    const { view } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('a.ts', ' ', 'M', 'modified')]) })
      r.diff.mockResolvedValue({ ok: false, error: { code: 'workspace-git/failed', message: 'io' } })
    })
    await flush()
    fireEvent.click(view.container.querySelector('[data-git-path="a.ts"] button[aria-expanded]')!)
    await flush()
    expect(view.container.querySelector('[data-git-diff="failed"]')?.textContent).toBe(en['git.diff.failed'])
  })

  it('unstages one row and unstages all with the section control', async () => {
    const { view, remote } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([
        entryOf('a.ts', 'M', ' ', 'modified'),
        entryOf('b.ts', 'A', ' ', 'added'),
      ]) })
    })
    await flush()
    fireEvent.click(view.container.querySelector('[data-git-path="a.ts"] [data-git-action="primary"]')!)
    expect(remote.apply).toHaveBeenLastCalledWith('s-test', 'unstage', ['a.ts'], expect.any(AbortSignal))
    await flush() // the mutation resets busy, re-enabling the section control
    fireEvent.click(view.container.querySelector('[data-git-section="staged"] [data-git-section-action]')!)
    expect(remote.apply).toHaveBeenLastCalledWith('s-test', 'unstage', ['a.ts', 'b.ts'], expect.any(AbortSignal))
  })

  it('stages all changes with the section control', async () => {
    const { view, remote } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('a.ts', ' ', 'M', 'modified'), entryOf('b.ts', '?', '?', 'untracked')]) })
    })
    await flush()
    fireEvent.click(view.container.querySelector('[data-git-section="changes"] [data-git-section-action]')!)
    expect(remote.apply).toHaveBeenLastCalledWith('s-test', 'stage', ['a.ts', 'b.ts'], expect.any(AbortSignal))
  })

  it('enables commit only with a message and staged changes, and clears on success', async () => {
    const { view, remote, instance } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('a.ts', 'M', ' ', 'modified')]) })
    })
    await flush()
    const commit = view.container.querySelector('[data-git-commit]') as HTMLButtonElement
    expect(commit.disabled).toBe(true)
    act(() => { fireEvent.change(view.container.querySelector('textarea')!, { target: { value: 'my message' } }) })
    expect(commit.disabled).toBe(false)
    fireEvent.click(commit)
    expect(remote.commit).toHaveBeenCalledWith('s-test', 'my message', expect.any(AbortSignal))
    await flush()
    expect(instance.getSnapshot().byTab[TAB]!.message).toBe('')
    expect(view.container.querySelector('[data-git-notice="info"]')?.textContent).toContain('abc1234')
  })

  it('commits with Ctrl+Enter', async () => {
    const { view, remote } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('a.ts', 'M', ' ', 'modified')]) })
    })
    await flush()
    act(() => { fireEvent.change(view.container.querySelector('textarea')!, { target: { value: 'via keys' } }) })
    // A plain keystroke does not commit; only Ctrl/Cmd+Enter does.
    fireEvent.keyDown(view.container.querySelector('textarea')!, { key: 'a' })
    expect(remote.commit).not.toHaveBeenCalled()
    fireEvent.keyDown(view.container.querySelector('textarea')!, { key: 'Enter', ctrlKey: true })
    expect(remote.commit).toHaveBeenCalledWith('s-test', 'via keys', expect.any(AbortSignal))
  })

  it('surfaces a nothing-to-commit failure as a notice', async () => {
    const { view } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('a.ts', 'M', ' ', 'modified')]) })
      r.commit.mockResolvedValue({ ok: false, error: { code: 'workspace-git/nothing-to-commit', message: 'nothing staged to commit' } })
    })
    await flush()
    act(() => { fireEvent.change(view.container.querySelector('textarea')!, { target: { value: 'x' } }) })
    fireEvent.click(view.container.querySelector('[data-git-commit]')!)
    await flush()
    expect(view.container.querySelector('[data-git-notice="error"]')?.textContent).toBe(en['git.notice.nothingToCommit'])
  })

  it('pushes and pulls, showing the result, and surfaces a sync error', async () => {
    const { view, remote } = mountGit()
    await flush()
    fireEvent.click(view.container.querySelector(`[aria-label="${en['git.action.push']}"]`)!)
    expect(remote.sync).toHaveBeenLastCalledWith('s-test', 'push', expect.any(AbortSignal))
    await flush()
    expect(view.container.querySelector('[data-git-notice="info"]')?.textContent).toBe(en['git.notice.pushed'])

    fireEvent.click(view.container.querySelector(`[aria-label="${en['git.action.pull']}"]`)!)
    expect(remote.sync).toHaveBeenLastCalledWith('s-test', 'pull', expect.any(AbortSignal))
    await flush()
    expect(view.container.querySelector('[data-git-notice="info"]')?.textContent).toBe(en['git.notice.pulled'])

    remote.sync.mockResolvedValue({ ok: false, error: { code: 'workspace-git/failed', message: 'no upstream' } })
    fireEvent.click(view.container.querySelector(`[aria-label="${en['git.action.pull']}"]`)!)
    expect(remote.sync).toHaveBeenLastCalledWith('s-test', 'pull', expect.any(AbortSignal))
    await flush()
    expect(view.container.querySelector('[data-git-notice="error"]')?.textContent).toContain('no upstream')
  })

  it('re-reads on the refresh control and when the change feed reports a write', async () => {
    const { view, remote } = mountGit()
    await flush()
    const before = remote.status.mock.calls.length
    fireEvent.click(view.container.querySelector(`[aria-label="${en.reload}"]`)!)
    await flush()
    expect(remote.status.mock.calls.length).toBeGreaterThan(before)
    const afterReload = remote.status.mock.calls.length
    act(() => { remote.feed.push(`${ROOT}/a.ts`) })
    await waitFor(() => { expect(remote.status.mock.calls.length).toBeGreaterThan(afterReload) })
  })

  it('shows a truncation note when the status was cut', async () => {
    const { view } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('a.ts', 'M', ' ', 'modified')], true) })
    })
    await flush()
    expect(view.container.querySelector('[data-git-row="truncated"]')?.textContent).toBe(en.truncated)
  })

  it('holds the last view when a status read fails, and detaches on abort', async () => {
    const { view, remote, controller, instance } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('a.ts', 'M', ' ', 'modified')]) })
    })
    await flush()
    // A failed refresh leaves the prior entries in place.
    remote.status.mockResolvedValue({ ok: false, error: { code: 'workspace-git/failed', message: 'io' } })
    fireEvent.click(view.container.querySelector(`[aria-label="${en.reload}"]`)!)
    await flush()
    expect(view.container.querySelector('[data-git-path="a.ts"]')).not.toBeNull()
    act(() => { controller.abort() })
    expect(instance.getSnapshot().byTab[TAB]).toBeUndefined()
    expect(view.container.querySelector('[data-git-state="ready"]')).toBeNull()
  })

  it('surfaces an apply failure as a notice', async () => {
    const { view } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('a.ts', ' ', 'M', 'modified')]) })
      r.apply.mockResolvedValue({ ok: false, error: { code: 'workspace-git/failed', message: 'index locked' } })
    })
    await flush()
    fireEvent.click(view.container.querySelector('[data-git-path="a.ts"] [data-git-action="primary"]')!)
    await flush()
    expect(view.container.querySelector('[data-git-notice="error"]')?.textContent).toContain('index locked')
  })

  it('falls back to the detached label and hides zero counts', async () => {
    const { view } = mountGit(ROOT, (r) => {
      r.branch.mockResolvedValue({ ok: false, error: { code: 'workspace-git/failed', message: 'x' } })
      r.status.mockResolvedValue({ ok: true, value: statusOf([]) })
    })
    await flush()
    expect(view.container.querySelector('[class*="branchName"]')?.textContent).toBe(en['git.branch.detached'])
    expect(view.container.querySelector('[data-git-count="ahead"]')).toBeNull()
    expect(view.container.querySelector('[data-git-count="behind"]')).toBeNull()
  })
})

describe('Git Tree type and title', () => {
  it('offers a Source Control guide capsule with a branch glyph', () => {
    const def = gitDefinition(makeTranslate(en))
    expect(def.title('x')).toBe(en['git.title'])
    const Glyph = def.guide?.[0]?.icon
    if (Glyph === undefined) throw new Error('expected a guide glyph')
    const { container } = render(<Glyph size={16} />)
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('draws the chip title with the branch glyph and the tab title', () => {
    const useTabInfo = (() => ({ tab: { title: 'Source Control' } })) as never
    const { container } = render(<GitTitle {...{ useTabInfo } as unknown as Parameters<typeof GitTitle>[0]} />)
    expect(container.textContent).toContain('Source Control')
    expect(container.querySelector('svg')).not.toBeNull()
  })
})
