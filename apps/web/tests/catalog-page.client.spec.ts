// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CatalogPage } from '../src/catalog/CatalogPage.tsx'

afterEach(() => {
  cleanup()
  delete document.body.dataset.dsDarkTheme
  delete document.body.dataset.taContrast
  window.history.replaceState({}, '', '/')
})

describe('CatalogPage (?catalog)', () => {
  it('renders primitives across sections and switches four palettes via DOM attributes only', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    render(createElement(CatalogPage))

    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy()
    expect(screen.getAllByRole('button').length).toBeGreaterThan(8)
    expect(screen.getAllByRole('switch').length).toBe(3)

    const darkBtn = document.querySelector<HTMLButtonElement>('[data-catalog-palette="dark"]')
    const hcLightBtn = document.querySelector<HTMLButtonElement>('[data-catalog-palette="hc-light"]')
    const hcDarkBtn = document.querySelector<HTMLButtonElement>('[data-catalog-palette="hc-dark"]')
    const lightBtn = document.querySelector<HTMLButtonElement>('[data-catalog-palette="light"]')
    expect(darkBtn && hcLightBtn && hcDarkBtn && lightBtn).toBeTruthy()

    fireEvent.click(darkBtn!)
    expect('dsDarkTheme' in document.body.dataset).toBe(true)
    expect(document.body.dataset.taContrast).toBeUndefined()

    fireEvent.click(hcLightBtn!)
    expect('dsDarkTheme' in document.body.dataset).toBe(false)
    expect(document.body.dataset.taContrast).toBe('high')

    fireEvent.click(hcDarkBtn!)
    expect('dsDarkTheme' in document.body.dataset).toBe(true)
    expect(document.body.dataset.taContrast).toBe('high')

    fireEvent.click(lightBtn!)
    expect('dsDarkTheme' in document.body.dataset).toBe(false)
    expect(document.body.dataset.taContrast).toBeUndefined()

    expect(setItemSpy).not.toHaveBeenCalled()
    setItemSpy.mockRestore()
  })

  it('opens the onboarding surface on demand instead of covering the page at load', () => {
    const appRoot = document.createElement('div')
    appRoot.id = 'root'
    document.body.append(appRoot)
    render(createElement(CatalogPage), { container: appRoot })

    expect(document.querySelector('[class*="onboardingOverlay"]')).toBeNull()
    expect(appRoot.inert).not.toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Open onboarding surface' }))
    expect(document.querySelector('[class*="onboardingOverlay"]')).not.toBeNull()
    expect(appRoot.inert).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Close onboarding surface' }))
    expect(document.querySelector('[class*="onboardingOverlay"]')).toBeNull()
    expect(appRoot.inert).toBe(false)
    appRoot.remove()
  })

  it('toggles interactive switch, modal, and toast states cleanly', () => {
    render(createElement(CatalogPage))
    const streamingSwitch = screen.getByRole('switch', { name: 'Streaming mode' })
    expect(streamingSwitch.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(streamingSwitch)
    expect(streamingSwitch.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(screen.getByRole('button', { name: 'Open modal' }))
    expect(screen.getByRole('dialog', { name: 'Session checkpoint' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Trigger toast' }))
    expect(screen.getByText('Applied Hilo palette preview to DOM.')).toBeTruthy()
  })
})
