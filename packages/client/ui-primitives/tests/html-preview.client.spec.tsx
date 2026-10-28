// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodeBlock } from '../src/markdown/CodeBlock.tsx'
import { HtmlPreview, type HtmlPreviewLabels } from '../src/markdown/HtmlPreview.tsx'
import { isHtmlSource, PREVIEW_CSP, previewDocument } from '../src/markdown/html-source.ts'

const labels: HtmlPreviewLabels = {
  run: 'Preview this HTML',
  title: 'HTML preview',
  reload: 'Reload preview',
  expand: 'Expand preview',
  collapse: 'Collapse preview',
  close: 'Close preview',
}

/** The preview's frame; there is only ever one in these tests. */
function frameOf(): HTMLIFrameElement {
  return document.querySelector('iframe') as HTMLIFrameElement
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('isHtmlSource', () => {
  it.each(['html', 'HTML', ' htm ', 'xhtml'])('accepts the %s fence', (lang) => {
    expect(isHtmlSource(lang, 'whatever')).toBe(true)
  })

  it.each(['ts', 'svg', 'xml', 'markdown'])('rejects the %s fence', (lang) => {
    expect(isHtmlSource(lang, '<!doctype html><p>x</p>')).toBe(false)
  })

  it('recognises an unnamed fence only when it is a whole HTML document', () => {
    expect(isHtmlSource(undefined, '<!DOCTYPE html>\n<p>x</p>')).toBe(true)
    expect(isHtmlSource('', '  <html lang="en"><body></body></html>')).toBe(true)
    expect(isHtmlSource(undefined, '<div>just a fragment</div>')).toBe(false)
    expect(isHtmlSource('  ', 'const a = 1')).toBe(false)
  })
})

describe('previewDocument', () => {
  it('puts the policy first in the head, after the doctype, so quirks mode is not triggered', () => {
    const out = previewDocument('<!doctype html><html><head><title>t</title></head><body>b</body></html>')
    expect(out.startsWith('<!doctype html>')).toBe(true)
    expect(out).toContain(`<head><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><title>`)
  })

  it('adds a head to a document that has none', () => {
    const out = previewDocument('<html lang="en"><body>b</body></html>')
    expect(out).toContain('<html lang="en"><head><meta http-equiv="Content-Security-Policy"')
    expect(out.indexOf('Content-Security-Policy')).toBeLessThan(out.indexOf('<body>'))
  })

  it('adds a head after a bare doctype', () => {
    const out = previewDocument('<!doctype html><p>hi</p>')
    expect(out).toMatch(/^<!doctype html><head><meta http-equiv="Content-Security-Policy"/)
    expect(out.endsWith('<p>hi</p>')).toBe(true)
  })

  it('wraps a fragment in a minimal page', () => {
    const out = previewDocument('<button>Go</button>')
    expect(out).toContain('<meta charset="utf-8">')
    expect(out).toContain('name="viewport"')
    expect(out).toContain('<body><button>Go</button></body>')
  })

  it('keeps the network closed: scripts and assets may load, nothing may be sent', () => {
    expect(PREVIEW_CSP).toContain("connect-src 'none'")
    expect(PREVIEW_CSP).toContain("frame-src 'none'")
    expect(PREVIEW_CSP).toContain("form-action 'none'")
    expect(PREVIEW_CSP).toContain("default-src 'none'")
  })
})

describe('HtmlPreview', () => {
  const html = '<!doctype html><html><head></head><body><h1>Hello</h1></body></html>'

  it('runs the page in a sandbox that never shares the app origin', () => {
    render(<HtmlPreview html={html} labels={labels} onClose={() => {}} />)
    const frame = frameOf()
    const sandbox = frame.getAttribute('sandbox')!.split(' ')
    expect(sandbox).toEqual(['allow-scripts', 'allow-forms', 'allow-modals'])
    expect(sandbox).not.toContain('allow-same-origin')
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(frame.getAttribute('srcdoc')).toContain('<h1>Hello</h1>')
    expect(frame.getAttribute('srcdoc')).toContain('Content-Security-Policy')
  })

  it('unrolls open on the frame after it mounts', async () => {
    const { container } = render(<HtmlPreview html={html} labels={labels} onClose={() => {}} />)
    const root = container.querySelector('[data-html-preview]')!
    await vi.waitFor(() => { expect(root.hasAttribute('data-open')).toBe(true) })
  })

  it('reloads by replacing the frame, which restarts the page', () => {
    render(<HtmlPreview html={html} labels={labels} onClose={() => {}} />)
    const before = frameOf()
    fireEvent.click(screen.getByRole('button', { name: 'Reload preview' }))
    expect(frameOf()).not.toBe(before)
  })

  it('enlarges and shrinks, and says which it will do next', () => {
    render(<HtmlPreview html={html} labels={labels} onClose={() => {}} />)
    const expand = screen.getByRole('button', { name: 'Expand preview' })
    expect(expand.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(expand)
    const collapse = screen.getByRole('button', { name: 'Collapse preview' })
    expect(collapse.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(collapse)
    expect(screen.getByRole('button', { name: 'Expand preview' })).toBeTruthy()
  })

  it('folds shut before it reports closed', async () => {
    const onClose = vi.fn()
    const { container } = render(<HtmlPreview html={html} labels={labels} onClose={onClose} />)
    const root = container.querySelector('[data-html-preview]')!
    await vi.waitFor(() => { expect(root.hasAttribute('data-open')).toBe(true) })
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    expect(root.hasAttribute('data-open')).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(400) })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes at once when the user asked for reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const onClose = vi.fn()
    render(<HtmlPreview html={html} labels={labels} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('animates when the page reports no preference', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const onClose = vi.fn()
    render(<HtmlPreview html={html} labels={labels} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    expect(onClose).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(400) })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not report closed after it was unmounted mid-fold', () => {
    vi.useFakeTimers()
    const onClose = vi.fn()
    const { unmount } = render(<HtmlPreview html={html} labels={labels} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    unmount()
    act(() => { vi.advanceTimersByTime(400) })
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('CodeBlock with an HTML preview', () => {
  const html = '<!doctype html>\n<html><body><p>hi</p></body></html>\n'
  const base = { copyLabel: 'Copy', copiedLabel: 'Copied' }

  it('offers a play button beside Copy for a settled html fence', () => {
    render(<CodeBlock code={html} lang="html" htmlPreview={labels} {...base} />)
    expect(screen.getByRole('button', { name: 'Preview this HTML' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy()
    expect(document.querySelector('[data-html-preview]')).toBeNull()
  })

  it('offers nothing without labels, for other languages, or while streaming', () => {
    const { rerender } = render(<CodeBlock code={html} lang="html" {...base} />)
    expect(screen.queryByRole('button', { name: 'Preview this HTML' })).toBeNull()
    rerender(<CodeBlock code="const a = 1" lang="ts" htmlPreview={labels} {...base} />)
    expect(screen.queryByRole('button', { name: 'Preview this HTML' })).toBeNull()
    rerender(<CodeBlock code={html} lang="html" streaming htmlPreview={labels} {...base} />)
    expect(screen.queryByRole('button', { name: 'Preview this HTML' })).toBeNull()
  })

  it('runs an unnamed fence that is a whole document', () => {
    render(<CodeBlock code={html} htmlPreview={labels} {...base} />)
    expect(screen.getByRole('button', { name: 'Preview this HTML' })).toBeTruthy()
  })

  it('toggles the preview window with the play button', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    render(<CodeBlock code={html} lang="html" htmlPreview={labels} {...base} />)
    const play = screen.getByRole('button', { name: 'Preview this HTML' })
    expect(play.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(play)
    expect(play.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('[data-html-preview]')).not.toBeNull()
    expect(frameOf().getAttribute('srcdoc')).toContain('<p>hi</p>')
    fireEvent.click(play)
    expect(document.querySelector('[data-html-preview]')).toBeNull()
  })

  it('closes the preview from its own close button', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    render(<CodeBlock code={html} lang="html" htmlPreview={labels} {...base} />)
    fireEvent.click(screen.getByRole('button', { name: 'Preview this HTML' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    expect(document.querySelector('[data-html-preview]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Preview this HTML' }).getAttribute('aria-pressed')).toBe('false')
  })
})
