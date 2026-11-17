// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BottomSheet } from '../src/index.ts'

afterEach(cleanup)

describe('BottomSheet', () => {
  it('renders nothing while closed', () => {
    render(<BottomSheet open={false} onClose={() => {}} title="Jobs">body</BottomSheet>)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('portals an accessible dialog with an optional visible heading', () => {
    render(<BottomSheet open onClose={() => {}} title="Jobs" heading className="extra"><p>body</p></BottomSheet>)
    const dialog = screen.getByRole('dialog', { name: 'Jobs' })
    expect(dialog.parentElement?.parentElement).toBe(document.body)
    expect(dialog.className).toContain('extra')
    expect(screen.getByRole('heading', { name: 'Jobs' })).toBeTruthy()
  })

  it('omits the heading by default', () => {
    render(<BottomSheet open onClose={() => {}} title="Jobs">body</BottomSheet>)
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('closes from Escape and the scrim, but not from other keys or the surface', () => {
    const onClose = vi.fn()
    render(<BottomSheet open onClose={onClose} title="Jobs">body</BottomSheet>)
    fireEvent.keyDown(document, { key: 'a' })
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(document.querySelector('[data-bottom-sheet-scrim]') as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('stops listening for Escape once closed', () => {
    const onClose = vi.fn()
    const { rerender } = render(<BottomSheet open onClose={onClose} title="Jobs">body</BottomSheet>)
    rerender(<BottomSheet open={false} onClose={onClose} title="Jobs">body</BottomSheet>)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })
})
