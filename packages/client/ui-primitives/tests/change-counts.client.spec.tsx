// @vitest-environment jsdom
/** The shared `+N −M` pair: which side shows, what it names, and when it is silent. */
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ChangeCounts } from '../src/ChangeCounts.tsx'

afterEach(cleanup)

const describeAdded = (count: number): string => `${String(count)} added`
const describeRemoved = (count: number): string => `${String(count)} removed`

/** The pair under test, with the two localized sentences every caller supplies. */
function counts(props: { added?: number | undefined; removed?: number | undefined }): ReturnType<typeof render> {
  return render(
    <ChangeCounts added={props.added} removed={props.removed} describeAdded={describeAdded} describeRemoved={describeRemoved} />,
  )
}

describe('ChangeCounts', () => {
  it('shows both sides in order, each in its own colour span', () => {
    const { container } = counts({ added: 12, removed: 3 })
    const pair = container.querySelector('[data-change-counts]')
    expect(pair?.textContent).toBe('+12 −3')
    expect(pair?.getAttribute('aria-label')).toBe('12 added, 3 removed')
    expect(pair?.querySelector('[class*="added"]')?.textContent).toBe('+12')
    expect(pair?.querySelector('[class*="removed"]')?.textContent).toBe('−3')
  })

  it('shows only the side that was measured', () => {
    const addedOnly = counts({ added: 4 })
    expect(addedOnly.container.querySelector('[data-change-counts]')?.textContent).toBe('+4')
    expect(addedOnly.container.querySelector('[data-change-counts]')?.getAttribute('aria-label')).toBe('4 added')
    addedOnly.unmount()

    const removedOnly = counts({ removed: 7 })
    expect(removedOnly.container.querySelector('[data-change-counts]')?.textContent).toBe('−7')
    expect(removedOnly.container.querySelector('[data-change-counts]')?.getAttribute('aria-label')).toBe('7 removed')
  })

  it('keeps a measured zero and formats larger counts as they are', () => {
    const zero = counts({ added: 0, removed: 0 })
    expect(zero.container.querySelector('[data-change-counts]')?.textContent).toBe('+0 −0')
    expect(zero.container.querySelector('[data-change-counts]')?.getAttribute('aria-label')).toBe('0 added, 0 removed')
    zero.unmount()

    const thousands = counts({ added: 1234, removed: 98765 })
    expect(thousands.container.querySelector('[data-change-counts]')?.textContent).toBe('+1234 −98765')
    expect(thousands.container.querySelector('[data-change-counts]')?.getAttribute('aria-label'))
      .toBe('1234 added, 98765 removed')
  })

  it('renders nothing when neither side was measured', () => {
    const { container } = counts({})
    expect(container.querySelector('[data-change-counts]')).toBeNull()
    expect(container.textContent).toBe('')
  })

  it('keeps a caller class beside its own', () => {
    const { container } = render(
      <ChangeCounts added={1} describeAdded={describeAdded} describeRemoved={describeRemoved} className="extra" />,
    )
    const pair = container.querySelector('[data-change-counts]')
    expect(pair?.className.split(' ')).toContain('extra')
    expect(pair?.textContent).toBe('+1')
  })
})
