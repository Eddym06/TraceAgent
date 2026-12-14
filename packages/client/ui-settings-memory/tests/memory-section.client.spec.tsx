// @vitest-environment jsdom
/** Memory opens on the Workspace in use: the open Session's, else the most recently active. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
import { MemorySection } from '../src/client/MemorySection.tsx'
import type { MemorySectionProps } from '../src/client/MemorySection.tsx'

afterEach(cleanup)

const ROWS = [{ id: 'alpha', title: 'Alpha' }, { id: 'beta', title: 'Beta' }, { id: 'gamma', title: 'Gamma' }]
const WORKSPACES = [
  { workspaceId: 'alpha', sessionIds: ['a1'] },
  { workspaceId: 'beta', sessionIds: ['b1'] },
  { workspaceId: 'gamma', sessionIds: ['c1'] },
]
const SESSIONS = { a1: { updatedAt: 1 }, b1: { updatedAt: 3 }, c1: { updatedAt: 2 } }

async function openedOn(current: string | undefined): Promise<string> {
  const listEntries = vi.fn(async () => [])
  const props = {
    listWorkspaces: async () => ROWS,
    listEntries,
    remember: vi.fn(),
    forget: vi.fn(),
    t: (key: string) => key,
    useSessions: (select: (state: unknown) => unknown) => select({ current, byId: SESSIONS }),
    useWorkspaces: (select: (state: unknown) => unknown) => select({ items: WORKSPACES }),
  } as unknown as MemorySectionProps
  render(<MemorySection {...props} />)
  await waitFor(() => { expect(listEntries).toHaveBeenCalled() })
  return (listEntries.mock.calls as unknown as string[][])[0]?.[0] ?? ''
}

describe('MemorySection opening Workspace', () => {
  it('opens on the Workspace of the open Session', async () => {
    await expect(openedOn('c1')).resolves.toBe('gamma')
  })

  it('opens on the most recently active Workspace with no Session open', async () => {
    await expect(openedOn(undefined)).resolves.toBe('beta')
  })
})
