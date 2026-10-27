// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/en.ts'
import { TurnChanges } from '../src/client/chat/TurnChanges.tsx'
import { summarizeChanges, type ActivityGroup, type ActivityItem } from '../src/client/chat/activity-groups.ts'
import { en } from '../src/client/locale.ts'

const t = makeTranslate(en, commonEn)

afterEach(cleanup)

function item(kind: ActivityItem['kind'], extra: Partial<ActivityItem>): ActivityItem {
  return { key: `${kind}:${extra.target}`, kind, status: 'ok', linesAdded: 0, linesRemoved: 0, ...extra }
}

function group(items: ActivityItem[]): ActivityGroup {
  return { id: 'g', phase: 'change', kind: 'edit', items, count: items.length, status: 'ok', linesAdded: 0, linesRemoved: 0 }
}

describe('summarizeChanges', () => {
  it('totals per path in first-touched order and skips reads, failures, and untargeted items', () => {
    const files = summarizeChanges([group([
      item('edit', { target: 'src/a.ts', linesAdded: 3, linesRemoved: 1 }),
      item('read', { target: 'src/r.ts' }),
      item('create', { target: 'src/b.ts', linesAdded: 10 }),
      item('edit', { target: 'src/a.ts', linesAdded: 2, linesRemoved: 2 }),
      item('edit', { target: 'src/bad.ts', linesAdded: 9, status: 'error' }),
      item('edit', {}),
      item('edit', { target: 'src/b.ts', linesAdded: 1 }),
    ])])
    expect(files).toEqual([
      { path: 'src/a.ts', linesAdded: 5, linesRemoved: 3, created: false },
      { path: 'src/b.ts', linesAdded: 11, linesRemoved: 0, created: true },
    ])
  })
})

describe('TurnChanges', () => {
  it('lists each changed file with its delta and a new badge', () => {
    const view = render(<TurnChanges t={t} groups={[group([
      item('edit', { target: 'src/a.ts', linesAdded: 3, linesRemoved: 1 }),
      item('create', { target: 'src/b.ts', linesAdded: 10 }),
    ])]} />)
    const root = view.getByRole('group', { name: 'Changes' })
    expect(root.textContent).toContain('2 files')
    expect(root.textContent).toContain('a.ts')
    expect(root.textContent).toContain('+13')
    expect(root.textContent).toContain('−1')
    expect(root.textContent).toContain('new')
  })

  it('renders nothing when no file changed', () => {
    const view = render(<TurnChanges t={t} groups={[group([item('read', { target: 'x' })])]} />)
    expect(view.container.firstChild).toBeNull()
  })
})
