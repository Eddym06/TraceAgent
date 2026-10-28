// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import type { WorkspaceGitHistoryEntry } from '@eddym06/traceagent-api-workspace-git/types'
import { layoutHistory } from '../src/client/git-graph.ts'
import { en } from '../src/client/locales.ts'
import { entryOf, mountGit, ROOT, statusOf } from './git-mount.client.tsx'

afterEach(cleanup)
const hash = (letter: string): string => letter.repeat(40)
const entry = (letter: string, parents: string[] = []): WorkspaceGitHistoryEntry => ({
  hash: hash(letter), parents: parents.map(hash), author: 'Eddy', email: 'eddy@example.com',
  date: '2026-09-26T12:00:00Z', refs: [], subject: `Commit ${letter}`,
})
async function flush(): Promise<void> { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }) }

describe('Git graph and bounded changes', () => {
  it('draws a real fork and merge without crossing unrelated node lanes', () => {
    const graph = layoutHistory([entry('a', ['b', 'c']), entry('b', ['d']), entry('c', ['d']), entry('d')])
    expect(graph.map(row => row.lane)).toEqual([0, 0, 1, 0])
    expect(graph[0]!.paths).toHaveLength(2)
    expect(graph[2]!.paths.some(path => path.d.includes('C'))).toBe(true)
    expect(graph[3]!.paths).toHaveLength(1)
  })

  it('paginates real IDs, opens commit details, and keeps graph visible when changes fold', async () => {
    const { view, remote } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf([entryOf('file.ts', ' ', 'M', 'modified')]) })
      r.history.mockResolvedValueOnce({ ok: true, value: { available: true, entries: [entry('a', ['b'])], nextOffset: 1 } })
        .mockResolvedValue({ ok: true, value: { available: true, entries: [entry('b')] } })
      r.commitDetails.mockResolvedValue({ ok: true, value: { hash: hash('a'), message: 'Full commit\n\nBody', files: [{ path: 'file.ts', status: 'M' }], truncated: false } })
    })
    await flush()
    expect(view.container.querySelector('[data-git-change-count]')?.textContent).toContain('1 changed files')
    fireEvent.click(view.container.querySelector('[data-git-node]')!)
    await flush()
    expect(remote.commitDetails).toHaveBeenCalledWith('s-test', hash('a'), expect.any(AbortSignal))
    expect(view.container.querySelector('[data-git-commit-details]')?.textContent).toContain('Body')
    fireEvent.click(view.container.querySelector('[data-git-history-more]')!)
    await flush()
    expect(remote.history).toHaveBeenLastCalledWith('s-test', 1, expect.any(AbortSignal))
    expect(view.container.querySelectorAll('[data-git-node]')).toHaveLength(2)
    fireEvent.click(view.container.querySelector('[data-git-changes-toggle]')!)
    expect(view.container.querySelector('[data-git-changes-body]')?.hasAttribute('hidden')).toBe(true)
    expect(view.container.querySelector('[data-git-history]')?.closest('[hidden]')).toBeNull()
  })

  it('bounds DOM rows for 5000 changes while allowing staging the last file', async () => {
    const { view, remote } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValue({ ok: true, value: statusOf(Array.from({ length: 5000 }, (_, i) => entryOf(`file-${i}.ts`, ' ', 'M', 'modified'))) })
    })
    await flush()
    expect(view.container.querySelectorAll('[data-git-entry]').length).toBeLessThanOrEqual(12)
    expect(view.container.querySelector('[data-git-change-count]')?.textContent).toContain('5000')
    fireEvent.scroll(view.container.querySelector('[data-git-change-scroll]')!, { target: { scrollTop: (5000 - 8) * 38 } })
    const last = view.container.querySelector('[data-git-path="file-4999.ts"]')!
    expect(last).not.toBeNull()
    fireEvent.click(last.querySelector('[data-git-action="primary"]')!)
    expect(remote.apply).toHaveBeenCalledWith('s-test', 'stage', ['file-4999.ts'], expect.any(AbortSignal))
    await flush()
  })

  it('retries initial status failure and history failure independently', async () => {
    const failure = { ok: false, error: { code: 'workspace-git/failed', message: 'Git unavailable' } }
    const { view } = mountGit(ROOT, (r) => {
      r.status.mockResolvedValueOnce(failure).mockResolvedValue({ ok: true, value: statusOf([]) })
      r.history.mockResolvedValueOnce(failure).mockResolvedValue({ ok: true, value: { available: true, entries: [entry('a')] } })
    })
    await flush()
    expect(view.container.querySelector('[data-git-state="failed"]')?.textContent).toContain('Git unavailable')
    fireEvent.click(view.container.querySelector('[data-git-state="failed"] button')!)
    await flush()
    expect(view.container.querySelector('[data-git-node]')).not.toBeNull()
  })

  it('ignores an older commit detail response after selection changes', async () => {
    let resolveOld!: (value: unknown) => void
    const { view } = mountGit(ROOT, (r) => {
      r.history.mockResolvedValue({ ok: true, value: { available: true, entries: [entry('a'), entry('b')] } })
      r.commitDetails.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve }))
        .mockResolvedValue({ ok: true, value: { hash: hash('b'), message: 'Latest selection', files: [], truncated: false } })
    })
    await flush()
    fireEvent.click(view.container.querySelector(`[data-git-node="${hash('a')}"]`)!)
    fireEvent.click(view.container.querySelector(`[data-git-node="${hash('b')}"]`)!)
    await flush()
    await act(async () => { resolveOld({ ok: true, value: { hash: hash('a'), message: 'Old selection', files: [], truncated: false } }) })
    expect(view.container.querySelector('[data-git-commit-details]')?.textContent).toContain('Latest selection')
    expect(view.container.querySelector('[data-git-commit-details]')?.textContent).not.toContain('Old selection')
  })

  it('retains history on refresh failure and retries offset zero rather than the next page', async () => {
    const { view, remote } = mountGit(ROOT, (r) => {
      r.history.mockResolvedValueOnce({ ok: true, value: { available: true, entries: [entry('a')], nextOffset: 50 } })
        .mockResolvedValueOnce({ ok: false, error: { code: 'workspace-git/failed', message: 'Read failed' } })
        .mockResolvedValue({ ok: true, value: { available: true, entries: [entry('b')] } })
    })
    await flush()
    fireEvent.click(view.getByRole('button', { name: en.reload }))
    await flush()
    expect(view.container.querySelector(`[data-git-node="${hash('a')}"]`)).not.toBeNull()
    fireEvent.click(view.container.querySelector('[data-git-history] [role="alert"] button')!)
    await flush()
    expect(remote.history).toHaveBeenLastCalledWith('s-test', 0, expect.any(AbortSignal))
    expect(view.container.querySelector(`[data-git-node="${hash('b')}"]`)).not.toBeNull()
  })
})
