// @vitest-environment jsdom
// Settled mermaid fences draw as diagrams; pending, streaming, and unparsable
// fences stay ordinary code blocks so the source text is never lost.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
import { MarkdownText } from './markdown-test-components.tsx'

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  parse: vi.fn(async (code: string) => {
    if (code.includes('BROKEN')) throw new Error('Parse error')
    return true
  }),
  render: vi.fn(async (id: string, code: string) => ({ svg: `<svg data-id="${id}"><text>${code.length}</text></svg>` })),
}))
vi.mock('mermaid', () => ({ default: mermaid }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const FENCE = '```mermaid\ngraph TD\n  A-->B\n```'

describe('mermaid fences', () => {
  it('draws a settled fence as a diagram with strict security', async () => {
    const { container } = render(<MarkdownText text={FENCE} />)
    await waitFor(() => { expect(container.querySelector('[data-mermaid-block] svg')).not.toBeNull() })
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: 'strict', startOnLoad: false }))
    expect(container.querySelector('[data-code-block-banner]')).toBeNull()
  })

  it('uses the dark theme when the document is dark', async () => {
    document.body.setAttribute('data-ds-dark-theme', '')
    try {
      const { container } = render(<MarkdownText text={FENCE} />)
      await waitFor(() => { expect(container.querySelector('[data-mermaid-block]')).not.toBeNull() })
      expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ theme: 'dark' }))
    } finally {
      document.body.removeAttribute('data-ds-dark-theme')
    }
  })

  it('keeps a streaming fence as code', () => {
    const { container } = render(<MarkdownText text={FENCE} streaming />)
    expect(container.querySelector('[data-code-block-banner]')).not.toBeNull()
    expect(mermaid.render).not.toHaveBeenCalled()
  })

  it('falls back to the code block when the source does not parse', async () => {
    const { container } = render(<MarkdownText text={'```mermaid\nBROKEN\n```'} />)
    await waitFor(() => { expect(mermaid.parse).toHaveBeenCalled() })
    expect(container.querySelector('[data-mermaid-block]')).toBeNull()
    expect(container.querySelector('[data-code-block-banner]')?.textContent).toContain('mermaid')
    expect(container.textContent).toContain('BROKEN')
  })
})
