// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { useMobilePresentation } from '../src/index.ts'

function Probe() {
  return <span data-testid="probe">{String(useMobilePresentation())}</span>
}

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.presentation
})

describe('useMobilePresentation', () => {
  it('is false without a published presentation', () => {
    render(<Probe />)
    expect(screen.getByTestId('probe').textContent).toBe('false')
  })

  it('follows the root element attribute as the frame changes it', async () => {
    render(<Probe />)
    await act(async () => {
      document.documentElement.dataset.presentation = 'mobile'
      await Promise.resolve()
    })
    expect(screen.getByTestId('probe').textContent).toBe('true')
    await act(async () => {
      document.documentElement.dataset.presentation = 'desktop'
      await Promise.resolve()
    })
    expect(screen.getByTestId('probe').textContent).toBe('false')
  })
})
