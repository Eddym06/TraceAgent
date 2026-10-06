// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import type { SessionCheckpointStorageBySessionValue } from '@eddym06/traceagent-api-session-controller/types'
import { CheckpointStorageRow, type CheckpointStorageRowProps } from '../src/client/settings/CheckpointStorageRow.tsx'
import { en } from '../src/client/locale.ts'

afterEach(cleanup)

const emptySessions: SessionCheckpointStorageBySessionValue = {
  available: true, totalBytesStore: 0, sessions: [],
}
const renderRow = (
  loadCheckpointUsage: CheckpointStorageRowProps['loadCheckpointUsage'],
  loadCheckpointStorageBySession: CheckpointStorageRowProps['loadCheckpointStorageBySession'] = async () => emptySessions,
) => render(<CheckpointStorageRow {...({
  loadCheckpointUsage, loadCheckpointStorageBySession, t: makeTranslate(en),
} as CheckpointStorageRowProps)} />)

describe('CheckpointStorageRow', () => {
  it('shows loading and then local usage', async () => {
    let resolve!: (value: Awaited<ReturnType<CheckpointStorageRowProps['loadCheckpointUsage']>>) => void
    renderRow(() => new Promise((value) => { resolve = value }))
    expect(screen.getByText('Calculating local usage…')).toBeDefined()
    resolve({ available: true, blobs: 2, manifests: 1, bytesTotal: 128 })
    expect(await screen.findByText('128 bytes · 2 blobs · 1 manifests')).toBeDefined()
  })

  it('shows logical usage grouped by persisted session', async () => {
    renderRow(async () => ({ available: true, blobs: 3, manifests: 2, bytesTotal: 200 }), async () => ({
      available: true,
      totalBytesStore: 200,
      sessions: [{
        sessionId: 'session-1' as never,
        sessionName: 'workspace-alpha',
        manifestCount: 2,
        fileCount: 3,
        bytesTotal: 4096,
        oldestCapturedAt: 1_000,
        newestCapturedAt: 2_000,
      }],
    }))
    expect(await screen.findByText('workspace-alpha')).toBeDefined()
    expect(screen.getByText(/3 files · 2 snapshots · .* logical bytes/)).toBeDefined()
    expect(screen.getByText(new Date(2_000).toLocaleString())).toBeDefined()
  })

  it('explains unavailable and failed store reads', async () => {
    renderRow(async () => ({ available: false, blobs: 0, manifests: 0, bytesTotal: 0 }))
    expect(await screen.findByText('Checkpoint storage is unavailable')).toBeDefined()
    cleanup()
    renderRow(() => Promise.reject(new Error('offline')))
    expect(await screen.findByText('Could not read checkpoint storage')).toBeDefined()
  })

  it('ignores a late response after unmount', () => {
    let resolve!: (value: Awaited<ReturnType<CheckpointStorageRowProps['loadCheckpointUsage']>>) => void
    const view = renderRow(() => new Promise((value) => { resolve = value }))
    view.unmount()
    resolve({ available: true, blobs: 0, manifests: 0, bytesTotal: 0 })
  })

  it('ignores a late error after unmount', () => {
    let reject!: (error: Error) => void
    const view = renderRow(() => new Promise((_resolve, fail) => { reject = fail }))
    view.unmount()
    reject(new Error('offline'))
  })
})
