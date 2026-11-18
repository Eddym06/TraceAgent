// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ThemeToggle, type ThemeToggleProps } from '../src/client/ThemeToggle.tsx'
import { en } from '../src/client/locales.ts'

const t = ((key: keyof typeof en) => en[key]) as ThemeToggleProps['t']

function face(initialDark: boolean) {
  const listeners = new Set<() => void>()
  let dark = initialDark
  return {
    setTheme: vi.fn(),
    isDark: () => dark,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    flip: () => { dark = !dark; for (const listener of listeners) listener() },
  }
}

function mount(theme: ReturnType<typeof face>) {
  return render(<ThemeToggle {...({ t, ...theme } as unknown as ThemeToggleProps)} />)
}

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.presentation
})

describe('ThemeToggle', () => {
  it('renders nothing in the desktop presentation', () => {
    const { container } = mount(face(true))
    expect(container.firstChild).toBeNull()
  })

  it('offers light while dark and writes the concrete theme on tap', () => {
    document.documentElement.dataset.presentation = 'mobile'
    const theme = face(true)
    mount(theme)
    fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }))
    expect(theme.setTheme).toHaveBeenCalledWith('light')
  })

  it('offers dark while light and follows a theme change made elsewhere', () => {
    document.documentElement.dataset.presentation = 'mobile'
    const theme = face(false)
    mount(theme)
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }))
    expect(theme.setTheme).toHaveBeenCalledWith('dark')
    act(() => { theme.flip() })
    expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeTruthy()
  })
})
