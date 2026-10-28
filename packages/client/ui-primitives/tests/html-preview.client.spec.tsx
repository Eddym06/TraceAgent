// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { CodeBlock } from '../src/markdown/CodeBlock.tsx'
import { HtmlPreview, type HtmlPreviewLabels } from '../src/markdown/HtmlPreview.tsx'
import { isHtmlSource, PREVIEW_CSP, previewDocument } from '../src/markdown/html-source.ts'

const labels: HtmlPreviewLabels = {
  run: 'Preview this HTML',
  stop: 'Show the code',
  title: 'HTML preview',
  reload: 'Reload preview',
  expand: 'Expand preview',
  collapse: 'Collapse preview',
}

/** The viewer's frame; there is only ever one in these tests. */
function frameOf(): HTMLIFrameElement {
  return document.querySelector('iframe') as HTMLIFrameElement
}

afterEach(cleanup)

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
    render(<HtmlPreview html={html} title="HTML preview" reloadKey={0} expanded={false} />)
    const frame = frameOf()
    const sandbox = frame.getAttribute('sandbox')!.split(' ')
    expect(sandbox).toEqual(['allow-scripts', 'allow-forms', 'allow-modals'])
    expect(sandbox).not.toContain('allow-same-origin')
    expect(frame.getAttribute('title')).toBe('HTML preview')
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(frame.getAttribute('srcdoc')).toContain('<h1>Hello</h1>')
    expect(frame.getAttribute('srcdoc')).toContain('Content-Security-Policy')
  })

  it('replaces the frame when the reload key changes, which restarts the page', () => {
    const { rerender } = render(<HtmlPreview html={html} title="t" reloadKey={0} expanded={false} />)
    const before = frameOf()
    rerender(<HtmlPreview html={html} title="t" reloadKey={1} expanded={false} />)
    expect(frameOf()).not.toBe(before)
  })

  it('is taller when expanded', () => {
    const { container, rerender } = render(<HtmlPreview html={html} title="t" reloadKey={0} expanded={false} />)
    const viewer = container.querySelector('[data-html-preview]')!
    const normal = viewer.className
    rerender(<HtmlPreview html={html} title="t" reloadKey={0} expanded />)
    expect(container.querySelector('[data-html-preview]')!.className).not.toBe(normal)
  })
})

describe('CodeBlock with an HTML preview', () => {
  const html = '<!doctype html>\n<html><body><p>hi</p></body></html>\n'
  const base = { copyLabel: 'Copy', copiedLabel: 'Copied' }

  it('offers a play button beside Copy for a settled html fence and keeps the code until it is pressed', () => {
    render(<CodeBlock code={html} lang="html" htmlPreview={labels} {...base} />)
    expect(screen.getByRole('button', { name: 'Preview this HTML' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy()
    expect(document.querySelector('[data-html-preview]')).toBeNull()
    expect(document.querySelector('pre')).not.toBeNull()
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

  it('turns the code area into the viewer, in the same block, and back again', () => {
    const { container } = render(<CodeBlock code={html} lang="html" htmlPreview={labels} {...base} />)
    const block = container.querySelector('.md-code-block')!
    fireEvent.click(screen.getByRole('button', { name: 'Preview this HTML' }))
    // The page runs where the code was: same block, same content area, no second window.
    expect(container.querySelectorAll('.md-code-block')).toHaveLength(1)
    const content = block.querySelector('[data-code-block-content]')!
    expect(content.querySelector('iframe')).not.toBeNull()
    expect(content.querySelector('pre')).toBeNull()
    expect(frameOf().getAttribute('srcdoc')).toContain('<p>hi</p>')
    // The button that started it now says it brings the code back, and shows pressed.
    const stop = screen.getByRole('button', { name: 'Show the code' })
    expect(stop.getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByRole('button', { name: 'Preview this HTML' })).toBeNull()
    fireEvent.click(stop)
    expect(content.querySelector('iframe')).toBeNull()
    expect(content.querySelector('pre')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Preview this HTML' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('shows reload and expand only while the page runs', () => {
    render(<CodeBlock code={html} lang="html" htmlPreview={labels} {...base} />)
    expect(screen.queryByRole('button', { name: 'Reload preview' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Expand preview' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Preview this HTML' }))
    expect(screen.getByRole('button', { name: 'Reload preview' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Expand preview' })).toBeTruthy()
  })

  it('reloads by replacing the frame', () => {
    render(<CodeBlock code={html} lang="html" htmlPreview={labels} {...base} />)
    fireEvent.click(screen.getByRole('button', { name: 'Preview this HTML' }))
    const before = frameOf()
    fireEvent.click(screen.getByRole('button', { name: 'Reload preview' }))
    expect(frameOf()).not.toBe(before)
  })

  it('enlarges and shrinks the viewer, and says which it will do next', () => {
    render(<CodeBlock code={html} lang="html" htmlPreview={labels} {...base} />)
    fireEvent.click(screen.getByRole('button', { name: 'Preview this HTML' }))
    const normal = document.querySelector('[data-html-preview]')!.className
    const expand = screen.getByRole('button', { name: 'Expand preview' })
    expect(expand.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(expand)
    expect(document.querySelector('[data-html-preview]')!.className).not.toBe(normal)
    const collapse = screen.getByRole('button', { name: 'Collapse preview' })
    expect(collapse.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(collapse)
    expect(document.querySelector('[data-html-preview]')!.className).toBe(normal)
  })

  it('still copies the source while the page runs', () => {
    render(<CodeBlock code={html} lang="html" htmlPreview={labels} {...base} />)
    fireEvent.click(screen.getByRole('button', { name: 'Preview this HTML' }))
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy()
  })
})
