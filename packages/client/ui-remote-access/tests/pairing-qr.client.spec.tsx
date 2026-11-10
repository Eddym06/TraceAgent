// @vitest-environment jsdom

import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PairingQr, pairingModules } from '../src/client/PairingQr.tsx'

describe('pairingModules', () => {
  it('returns a square matrix with dark modules', () => {
    const grid = pairingModules('http://127.0.0.1:3081/?token=abc')
    expect(grid.length).toBeGreaterThan(20)
    expect(grid.every(row => row.length === grid.length)).toBe(true)
    expect(grid.flat().some(Boolean)).toBe(true)
    expect(grid.flat().some(dark => !dark)).toBe(true)
  })

  it('grows with a longer link', () => {
    const short = pairingModules('http://a/?t=x').length
    const long = pairingModules(`https://very-long-name.trycloudflare.com/?token=${'x'.repeat(60)}`).length
    expect(long).toBeGreaterThan(short)
  })
})

describe('PairingQr', () => {
  it('draws rounded modules, finder rings, the gradient, and the center mark', () => {
    const view = render(<PairingQr url="http://127.0.0.1:3081/?token=abc" label="Pairing code" />)
    const svg = view.container.querySelector('svg[data-pairing-qr]')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('aria-label')).toBe('Pairing code')
    expect(svg?.getAttribute('role')).toBe('img')
    // Hundreds of dots, three finder rings, three cores, the paper and the logo plate.
    expect(view.container.querySelectorAll('circle').length).toBeGreaterThan(80)
    expect(view.container.querySelectorAll('stop')).toHaveLength(3)
    expect(view.container.querySelectorAll('rect').length).toBeGreaterThanOrEqual(8)
  })

  it('keeps a square view box with its quiet zone', () => {
    const view = render(<PairingQr url="http://127.0.0.1:3081/?token=abc" label="Pairing code" />)
    const svg = view.container.querySelector('svg[data-pairing-qr]')
    const [width, height] = (svg?.getAttribute('viewBox') ?? '').split(' ').slice(2)
    expect(width).toBe(height)
    const count = pairingModules('http://127.0.0.1:3081/?token=abc').length
    expect(Number(width)).toBe(count + 4)
  })
})
