// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { CheckpointStorageRow, type CheckpointStorageRowProps } from '../src/client/settings/CheckpointStorageRow.tsx'
import { en } from '../src/client/locale.ts'

afterEach(cleanup)

const renderRow = (loadCheckpointUsage: CheckpointStorageRowProps['loadCheckpointUsage']) =>
  render(<CheckpointStorageRow {...({ loadCheckpointUsage, t: makeTranslate(en) } as CheckpointStorageRowProps)} />)

describe('CheckpointStorageRow', () => {
  it('shows loading and then local usage', async () => {
    let resolve!: (value: Awaited<ReturnType<CheckpointStorageRowProps['loadCheckpointUsage']>>) => void
    renderRow(() => new Promise((value) => { resolve = value }))
    expect(screen.getByText('Calculating local usage…')).toBeDefined()
    resolve({ available: true, blobs: 2, manifests: 1, bytesTotal: 128 })
    expect(await screen.findByText('128 bytes · 2 blobs · 1 manifests')).toBeDefined()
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
