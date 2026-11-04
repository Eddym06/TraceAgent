// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/en.ts'
import { TraceWaterfall } from '../src/client/chat/TraceWaterfall.tsx'
import { buildWaterfall, type ActivityGroup } from '../src/client/chat/activity-groups.ts'
import { en } from '../src/client/locale.ts'

const t = makeTranslate(en, commonEn)

afterEach(cleanup)

function group(id: string, extra: Partial<ActivityGroup>): ActivityGroup {
  return {
    id, phase: 'explore', kind: 'read', items: [], count: 1, status: 'ok', linesAdded: 0, linesRemoved: 0, ...extra,
  }
}

describe('buildWaterfall', () => {
  it('places timed groups on one axis and skips untimed ones', () => {
    const { spanMs, rows } = buildWaterfall([
      group('a', { startMs: 1_000, durationMs: 1_000 }),
      group('untimed', {}),
      group('b', { startMs: 3_000, durationMs: 1_000 }),
    ])
    expect(spanMs).toBe(3_000)
    expect(rows.map(row => row.id)).toEqual(['a', 'b'])
    expect(rows[0]!.offset).toBe(0)
    expect(rows[0]!.width).toBeCloseTo(33.33, 1)
    expect(rows[1]!.offset).toBeCloseTo(66.67, 1)
  })

  it('returns no rows for fewer than two timed groups', () => {
    expect(buildWaterfall([group('a', { startMs: 1, durationMs: 5 })]).rows).toEqual([])
    expect(buildWaterfall([]).spanMs).toBe(0)
  })

  it('keeps instant steps visible and inside the axis', () => {
    const { rows } = buildWaterfall([
      group('a', { startMs: 0, durationMs: 0 }),
      group('b', { startMs: 10_000, durationMs: 0 }),
    ])
    expect(rows[0]!.width).toBe(1.5)
    expect(rows[1]!.offset).toBe(98.5)
    expect(rows[1]!.width).toBeLessThanOrEqual(1.5)
  })
})

describe('TraceWaterfall', () => {
  const groups = [
    group('a', { startMs: 0, durationMs: 400, phase: 'explore' }),
    group('b', { startMs: 500, durationMs: 1_500, phase: 'verify', status: 'error', kind: 'command' }),
  ]

  it('renders one labelled bar per timed group with its wall time', () => {
    const view = render(<TraceWaterfall groups={groups} t={t} />)
    const root = view.getByRole('group', { name: 'Execution trace' })
    expect(root.querySelectorAll('button')).toHaveLength(2)
    expect(root.textContent).toContain('Total 2s')
    expect(root.textContent).toContain('0.4s')
    expect(root.textContent).toContain('1.5s')
  })

  it('renders nothing when there is no timing to show', () => {
    const view = render(<TraceWaterfall groups={[group('a', {})]} t={t} />)
    expect(view.container.firstChild).toBeNull()
  })

  it('focuses and scrolls to the matching timeline row on click', () => {
    const row = document.createElement('button')
    row.dataset.activityGroup = 'b'
    const scrollIntoView = vi.fn()
    row.scrollIntoView = scrollIntoView
    document.body.append(row)
    const view = render(<TraceWaterfall groups={groups} t={t} />)
    const bars = view.container.querySelectorAll('button')
    fireEvent.click(bars[1]!)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
    expect(document.activeElement).toBe(row)
    fireEvent.click(bars[0]!)
    row.remove()
  })
})

describe('TraceWaterfall tooltips', () => {
  it('anchors a tooltip to the ribbon end it sits near and centres the rest', () => {
    const spread = [
      group('first', { startMs: 0, durationMs: 100 }),
      group('middle', { startMs: 4_500, durationMs: 100 }),
      group('last', { startMs: 9_900, durationMs: 100 }),
    ]
    const view = render(<TraceWaterfall groups={spread} t={t} />)
    const segments = [...view.container.querySelectorAll<HTMLElement>('button')]
    expect(segments.map(segment => segment.getAttribute('data-tip'))).toEqual(['start', 'middle', 'end'])
    expect(segments[0]!.getAttribute('aria-label')).toContain('0.1s')
    expect(segments[0]!.textContent).toContain('0.1s')
  })
})
