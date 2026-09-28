// @vitest-environment jsdom
import { expect, vi } from 'vitest'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import { ok } from '@eddym06/traceagent-remote-mock'
import { createClientTest, webApp } from '@eddym06/traceagent-client-test-runtime/src/assembly/index.ts'
import { gitFace } from '../src/client/git-face.ts'
import { createGitStore } from '../src/client/git-store.ts'
import { SESSION, TAB } from './git-mount.client.tsx'

const SELF = '@eddym06/traceagent-client-ui-sidebar-files'
const it = createClientTest({ roster: webApp.closure([SELF]) })

it('loads Source Control through the real Loader and calls history/details through the assembled Remote', async ({ mock, start }) => {
  const hash = 'a'.repeat(40)
  mock.remote.workspaceGit.history.mockResolvedValue(ok({ available: true, entries: [{
    hash, parents: [], author: 'Eddy', email: 'eddy@example.com', date: '2026-09-26T12:00:00Z', refs: ['HEAD -> main'], subject: 'Real composition',
  }] }))
  mock.remote.workspaceGit.commitDetails.mockResolvedValue(ok({ hash, message: 'Full message', files: [{ path: 'file.ts', status: 'A' }], truncated: false }))
  const client = await start()
  expect(client.ctx.sidebarRightTabs.get('git-tree')?.id).toBe(`${SELF}#git-tree`)
  const store = createGitStore().create()
  store.actions.start(TAB)
  const face = gitFace(client.ctx.remote)(SESSION, store.actions)
  const controller = new AbortController()
  face.loadHistory(TAB, 0, controller.signal)
  await vi.waitFor(() => { expect(store.getSnapshot().byTab[TAB]?.history[0]?.hash).toBe(hash) })
  face.loadCommitDetails(TAB, hash, controller.signal)
  await vi.waitFor(() => { expect(store.getSnapshot().byTab[TAB]?.commitDetails?.message).toBe('Full message') })
  expect(mock.remote.workspaceGit.history).toHaveBeenCalledWith(SESSION, 0)
  expect(mock.remote.workspaceGit.commitDetails).toHaveBeenCalledWith(SESSION, hash)
  await client.unload(SELF)
  expect(client.ctx.sidebarRightTabs.get('git-tree')).toBeUndefined()
}, 60_000)
