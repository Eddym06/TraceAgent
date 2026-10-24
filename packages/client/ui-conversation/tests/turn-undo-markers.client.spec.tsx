// @vitest-environment jsdom
/**
 * The in-tab undo marker: an undo records a turn range, a redo drops the newest
 * one, and every reader re-renders on either.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import {
  isUndone, markRedone, markUndone, resetUndone, useUndoneRevision,
} from '../src/client/turn-undo-markers.ts'

afterEach(() => { resetUndone() })

/** A reader that prints the revision it rendered at. */
function RevisionReader() {
  return <span data-revision>{useUndoneRevision()}</span>
}

describe('turn undo markers', () => {
  it('covers the turns one undo restored', () => {
    markUndone('s1', { from: 2, through: 4 })
    expect(isUndone('s1', 1)).toBe(false)
    expect(isUndone('s1', 2)).toBe(true)
    expect(isUndone('s1', 4)).toBe(true)
    expect(isUndone('s1', 5)).toBe(false)
    // Another session keeps its own ranges.
    expect(isUndone('s2', 3)).toBe(false)
  })

  it('drops only the newest range on a redo, since a redo reverses the newest undo', () => {
    markUndone('s1', { from: 1, through: 1 })
    markUndone('s1', { from: 2, through: 3 })
    expect(markRedone('s1')).toBe(true)
    expect(isUndone('s1', 2)).toBe(false)
    expect(isUndone('s1', 1)).toBe(true)
    expect(markRedone('s1')).toBe(true)
    expect(isUndone('s1', 1)).toBe(false)
  })

  it('reports nothing to clear when this tab showed nothing undone', () => {
    expect(markRedone('s-none')).toBe(false)
    markUndone('s1', { from: 1, through: 1 })
    markRedone('s1')
    expect(markRedone('s1')).toBe(false)
  })

  it('re-renders every reader when a range is recorded or dropped', () => {
    render(<RevisionReader />)
    const before = screen.getByText((_, el) => el?.hasAttribute('data-revision') === true).textContent
    act(() => { markUndone('s1', { from: 1, through: 1 }) })
    const afterUndo = screen.getByText((_, el) => el?.hasAttribute('data-revision') === true).textContent
    expect(afterUndo).not.toBe(before)
    act(() => { markRedone('s1') })
    const afterRedo = screen.getByText((_, el) => el?.hasAttribute('data-revision') === true).textContent
    expect(afterRedo).not.toBe(afterUndo)
  })

  it('forgets every range on reset', () => {
    markUndone('s1', { from: 1, through: 2 })
    resetUndone()
    expect(isUndone('s1', 1)).toBe(false)
  })
})
