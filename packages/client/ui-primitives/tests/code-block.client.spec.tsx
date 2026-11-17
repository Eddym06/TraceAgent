// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { CodeBlock as LocalizedCodeBlock } from '../src/markdown/CodeBlock.tsx'
import { ProgressiveHighlightSession, StreamingHighlightSession, highlightToHtml, subscribeGrammarLoaded } from '../src/markdown/highlight.ts'
import { markdownLabels } from './labels.client.ts'

function CodeBlock(props: Omit<ComponentProps<typeof LocalizedCodeBlock>, 'copyLabel' | 'copiedLabel'>) {
  return <LocalizedCodeBlock {...props} {...markdownLabels.code} />
}

afterEach(cleanup)

beforeEach(() => {
  vi.useRealTimers()
})

describe('highlightToHtml', () => {
  it('highlights a registered grammar into css-variables token spans', () => {
    const html = highlightToHtml('const x: number = 1', 'typescript')
    expect(html).toContain('pre class="shiki css-variables"')
    expect(html).toContain('var(--shiki-')
  })

  it.each([['ts'], ['js'], ['bash'], ['sh'], ['jsonc']])('resolves the %s alias', (alias) => {
    expect(highlightToHtml('x', alias)).toContain('shiki')
  })

  it('leaves a source past the ceiling plain, so one big file cannot block the frame', () => {
    expect(highlightToHtml('x'.repeat(60_001), 'typescript')).toBeUndefined()
  })

  it('leaves a minified source plain even under the character ceiling', () => {
    // One 1 001-character line: the tokenizer's cost grows with a line's token
    // count, so this is the shape that used to freeze a saved bundle.
    expect(highlightToHtml('x'.repeat(1_001), 'typescript')).toBeUndefined()
  })

  it('keeps the retained renderer plain past the same ceiling', () => {
    // The document view streams page by page, so this arm — not the settled one —
    // is what a large file reaches.
    const session = new StreamingHighlightSession()
    expect(session.updateFrame('x'.repeat(60_001), 'ts')).toBeUndefined()
    expect(session.updateFrame('x'.repeat(60_001) + '\ny', 'ts')).toBeUndefined()
    expect(session.updateFrame('x'.repeat(1_001), 'ts')).toBeUndefined()
    // A source back under the ceiling tokenizes again.
    expect(session.updateFrame('const x = 1', 'ts')).not.toBeUndefined()
  })

  it('returns undefined for unknown or absent languages', () => {
    expect(highlightToHtml('x', 'cobol')).toBeUndefined()
    expect(highlightToHtml('x', undefined)).toBeUndefined()
  })

  // Every read-tool language hint whose grammar loads lazily (the boot set —
  // ts/js/shell/sh/json — is covered above). Touching each one drives its own
  // dynamic import thunk, so the whole LAZY_GRAMMARS table is exercised.
  const LAZY_ALIASES = [
    'py', 'rb', 'go', 'rs', 'java', 'c', 'cpp', 'cs', 'kotlin', 'swift', 'php',
    'yaml', 'toml', 'ini', 'md', 'mdx', 'html', 'css', 'scss', 'less', 'sql',
    'xml', 'lua',
  ]

  it('lazily loads every read-card grammar: plain first, highlighted after load', async () => {
    const registered = Promise.withResolvers<undefined>()
    // Registration notifications, not a private polling deadline, establish readiness.
    const stop = subscribeGrammarLoaded(() => {
      if (LAZY_ALIASES.every(alias => highlightToHtml('x', alias) !== undefined)) registered.resolve(undefined)
    })
    try {
      for (const alias of LAZY_ALIASES) expect(highlightToHtml('x', alias), alias).toBeUndefined()
      await registered.promise
      for (const alias of LAZY_ALIASES) expect(highlightToHtml('x', alias), alias).toContain('shiki')
    } finally {
      stop()
    }
  })
})

describe('CodeBlock', () => {
  it('reports the stable source-content wrapper to its owner', () => {
    const contentRef = vi.fn<(node: HTMLDivElement | null) => void>()
    const view = render(<CodeBlock code="plain text" contentRef={contentRef} />)
    const content = view.container.querySelector('[data-code-block-content]')
    expect(contentRef).toHaveBeenCalledWith(content)
    view.rerender(<CodeBlock code="updated text" contentRef={contentRef} />)
    expect(view.container.querySelector('[data-code-block-content]')).toBe(content)
    view.unmount()
    expect(contentRef).toHaveBeenLastCalledWith(null)
  })

  it('renders the highlighted tree for TypeScript', () => {
    const view = render(<CodeBlock code={'const a = 1\n'} lang="ts" />)
    const pre = view.container.querySelector('pre.shiki')
    expect(pre).not.toBeNull()
    expect(pre!.textContent).toBe('const a = 1')
    expect(pre!.querySelectorAll('span[style]').length).toBeGreaterThan(1)
    expect(view.container.querySelector('[data-line-numbers]')).toBeNull()
  })

  it.each(['ts', 'unregistered'])('numbers %s source lines without copying the gutter', async (lang) => {
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.useFakeTimers()
    try {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
      const code = 'const first = 1\n\nconst last = 3'
      const view = render(<CodeBlock code={`${code}\n`} lang={lang} lineNumbers />)
      expect(view.container.querySelector('[data-line-numbers]')).not.toBeNull()
      expect([...view.container.querySelectorAll('code > .line')].map(line => line.textContent))
        .toEqual(['const first = 1', '', 'const last = 3'])
      expect(view.container.querySelector('pre')!.textContent).toBe(code)
      await act(async () => { fireEvent.click(view.getByRole('button', { name: '复制' })) })
      expect(writeText).toHaveBeenCalledWith(code)
      await act(async () => { await vi.runOnlyPendingTimersAsync() })
    } finally {
      cleanup()
      vi.useRealTimers()
      if (clipboard === undefined) Reflect.deleteProperty(navigator, 'clipboard')
      else Object.defineProperty(navigator, 'clipboard', clipboard)
    }
  })

  it('keeps an empty numbered line and widens the gutter as streaming content grows', () => {
    const view = render(<CodeBlock code="" lineNumbers />)
    expect(view.container.querySelectorAll('code > .line')).toHaveLength(1)
    expect(view.container.querySelector('pre')!.textContent).toBe('')
    const gutter = () => view.container.querySelector<HTMLElement>('[data-line-numbers]')!
      .style.getPropertyValue('--dsl-code-block-line-number-width')
    expect(gutter()).toBe('2ch')
    view.rerender(<CodeBlock code="const first = 1" lang="ts" streaming lineNumbers />)
    const code = ['const first = 1', ...Array.from({ length: 99 }, (_, index) => `const line${index} = 0`)].join('\n')
    view.rerender(<CodeBlock code={code} lang="ts" streaming lineNumbers />)
    expect(view.container.querySelectorAll('code > .line')).toHaveLength(100)
    const firstLine = view.container.querySelector('code > .line')
    expect(view.container.querySelector('pre')!.textContent).toBe(code)
    expect(gutter()).toBe('3ch')
    view.rerender(<CodeBlock code={code} lang="ts" lineNumbers />)
    expect(view.container.querySelector('code > .line')).toBe(firstLine)
    expect(gutter()).toBe('3ch')
  })

  it('renders the plain arm for an unknown language with the text verbatim', () => {
    const view = render(<CodeBlock code={'IDENTIFICATION DIVISION.'} lang="cobol" />)
    expect(view.container.querySelector('pre.shiki')).toBeNull()
    expect(view.getByText('IDENTIFICATION DIVISION.')).toBeTruthy()
  })

  it('renders the plain arm when no language is given', () => {
    const view = render(<CodeBlock code="plain text" />)
    expect(view.container.querySelector('pre.shiki')).toBeNull()
    expect(view.getByText('plain text')).toBeTruthy()
  })

  it('shows the language banner and copies the pre textContent', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    render(<CodeBlock code={'const a = 1\n'} lang="ts" />)
    expect(screen.getByText('ts')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
    expect(writeText).toHaveBeenCalledWith('const a = 1')
    // Flush the clipboard promise under fake timers before asserting the label.
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByRole('button', { name: '复制成功' })).toBeTruthy()
    // While the ok label is showing, further clicks are no-ops.
    fireEvent.click(screen.getByRole('button', { name: '复制成功' }))
    expect(writeText).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(screen.getByRole('button', { name: '复制' })).toBeTruthy()
  })

  it('does not claim success when clipboard.writeText rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    render(<CodeBlock code="plain body" />)
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByRole('button', { name: '复制' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '复制成功' })).toBeNull()
  })

  it('falls back to execCommand when clipboard.writeText is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    })
    const exec = vi.fn().mockReturnValue(true)
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: exec,
    })
    render(<CodeBlock code="plain body" />)
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
    expect(exec).toHaveBeenCalledWith('copy')
    expect(await screen.findByRole('button', { name: '复制成功' })).toBeTruthy()
  })

  it('does not claim success when execCommand throws or is absent', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    })
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: () => {
        throw new Error('denied')
      },
    })
    const denied = render(<CodeBlock code="plain body" />)
    fireEvent.click(denied.getByRole('button', { name: '复制' }))
    await Promise.resolve()
    expect(denied.getByRole('button', { name: '复制' })).toBeTruthy()
    denied.unmount()

    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: undefined,
    })
    const absent = render(<CodeBlock code="plain body" />)
    fireEvent.click(absent.getByRole('button', { name: '复制' }))
    await Promise.resolve()
    expect(absent.getByRole('button', { name: '复制' })).toBeTruthy()
    expect(absent.queryByRole('button', { name: '复制成功' })).toBeNull()
  })
})

/** Run every step of a session, bounded so a step that never finishes fails instead of hanging. */
function drain(session: ProgressiveHighlightSession, limit = 400): number {
  let steps = 0
  while (session.step()) {
    steps += 1
    if (steps > limit) throw new Error('the session never finished')
  }
  return steps
}

/** Let a progressive view's idle slices run. */
async function settle(rounds = 30): Promise<void> {
  await act(async () => {
    for (let round = 0; round < rounds; round++) await new Promise(resolve => setTimeout(resolve, 0))
  })
}

describe('ProgressiveHighlightSession', () => {
  it('colours a source past the line ceiling except the line it must skip', () => {
    const long = 'x'.repeat(1_001)
    const session = new ProgressiveHighlightSession()
    session.prepare(['const first = 1', long, 'const last = 3'].join('\n'), 'ts')
    drain(session)
    const lines = session.highlighted
    // Only the two complete lines are coloured; the unterminated tail is the caller's.
    expect(lines).toHaveLength(2)
    expect(lines[0]!.some(span => span.style.color?.includes('var(--shiki-'))).toBe(true)
    // The minified line stays plain rather than blocking the frame for seconds.
    expect(lines[1]).toBeUndefined()
  })

  it('bounds every step, so one call never tokenizes the whole file', () => {
    const code = Array.from({ length: 3_000 }, (_, index) => `const a${index} = ${index}`).join('\n')
    const session = new ProgressiveHighlightSession()
    session.prepare(code, 'ts')
    expect(session.pending).toBe(true)
    expect(session.step()).toBe(true)
    // A step takes a bounded slice of lines, never the whole source.
    expect(session.highlighted.length).toBeGreaterThan(0)
    expect(session.highlighted.length).toBeLessThanOrEqual(200)
    drain(session)
    expect(session.pending).toBe(false)
    expect(session.highlighted).toHaveLength(2_999)
  })

  it('keeps the coloured prefix and resumes when the source grows by a page', () => {
    const page = `${Array.from({ length: 150 }, (_, index) => `const a${index} = ${index}`).join('\n')}\n`
    const session = new ProgressiveHighlightSession()
    session.prepare(page, 'ts')
    drain(session)
    expect(session.highlighted).toHaveLength(150)
    const firstLine = session.highlighted[0]
    session.prepare(`${page}const tail = 1\n`, 'ts')
    // The page already coloured is not tokenized again.
    expect(session.highlighted).toHaveLength(150)
    expect(session.highlighted[0]).toBe(firstLine)
    drain(session)
    expect(session.highlighted).toHaveLength(151)
  })

  it('keeps its progress when prepare receives the same source again', () => {
    const session = new ProgressiveHighlightSession()
    session.prepare('const a = 1\n', 'ts')
    drain(session)
    const coloured = session.highlighted
    const generation = session.currentGeneration
    // A re-render passes the same source; nothing is discarded or re-tokenized.
    session.prepare('const a = 1\n', 'ts')
    expect(session.currentGeneration).toBe(generation)
    expect(session.highlighted).toBe(coloured)
  })

  it('breaks a slice at the character budget before the line cap', () => {
    // 82-character lines: 1 500 characters stop the first slice far short of 60 lines.
    const line = `const x = '${'a'.repeat(70)}'`
    const session = new ProgressiveHighlightSession()
    session.prepare(Array.from({ length: 300 }, () => line).join('\n'), 'ts')
    session.step()
    expect(session.highlighted.length).toBeGreaterThan(0)
    expect(session.highlighted.length).toBeLessThan(60)
    session.step()
    expect(session.highlighted.length).toBeLessThan(160)
  })

  it('discards the prefix when the language changes', () => {
    const session = new ProgressiveHighlightSession()
    session.prepare('const a = 1\n', 'ts')
    drain(session)
    const generation = session.currentGeneration
    session.prepare('const a = 1\n', 'json')
    expect(session.currentGeneration).not.toBe(generation)
    expect(session.highlighted).toHaveLength(0)
    drain(session)
    expect(session.highlighted).toHaveLength(1)
  })

  it('refuses a generated artifact past its own ceiling', () => {
    const session = new ProgressiveHighlightSession()
    session.prepare(`const a = 1\n${'x'.repeat(1_000_001)}`, 'ts')
    expect(session.pending).toBe(false)
    expect(session.step()).toBe(false)
  })

  it('refuses an unknown language', () => {
    const session = new ProgressiveHighlightSession()
    session.prepare('IDENTIFICATION DIVISION.\n', 'cobol')
    expect(session.pending).toBe(false)
    expect(session.step()).toBe(false)
  })

  it('refuses an absent language', () => {
    const session = new ProgressiveHighlightSession()
    session.prepare('const a = 1\n', undefined)
    expect(session.pending).toBe(false)
    expect(session.step()).toBe(false)
  })
})

describe('CodeBlock progressive view', () => {
  it('colours a large numbered file across idle slices and leaves its long line plain', async () => {
    const long = 'x'.repeat(1_001)
    const code = ['const first = 1', long, 'const last = 3'].join('\n')
    const view = render(<CodeBlock code={code} lang="ts" lineNumbers />)
    // Plain until the idle slices run.
    expect(view.container.querySelector('pre.shiki')).toBeNull()
    await settle()

    const pre = view.container.querySelector('pre.shiki')
    expect(pre).not.toBeNull()
    expect([...view.container.querySelectorAll('code > .line')].map(line => line.textContent))
      .toEqual(['const first = 1', long, 'const last = 3'])
    const lines = [...view.container.querySelectorAll<HTMLElement>('code > .line')]
    // The first complete line gained token spans; the skipped line and the tail did not.
    expect(lines[0]!.querySelectorAll('span[style]').length).toBeGreaterThan(0)
    expect(lines[1]!.querySelectorAll('span[style]')).toHaveLength(0)
    expect(lines[2]!.querySelectorAll('span[style]')).toHaveLength(0)
    // Copying still yields the whole source, gutter excluded.
    expect(pre!.textContent).toBe(code)
  })

  it('drops its cached groups when the source stops extending the previous one', async () => {
    const long = 'x'.repeat(1_001)
    const view = render(<CodeBlock code={['const a = 1', long].join('\n')} lang="ts" lineNumbers />)
    await settle()
    expect(view.container.querySelector('pre.shiki')).not.toBeNull()
    // A different source under the same grammar is not an extension: the session
    // starts a new generation and the renderer drops the groups it had built.
    view.rerender(<CodeBlock code={['const b = 2', long].join('\n')} lang="ts" lineNumbers />)
    await settle()
    expect([...view.container.querySelectorAll('code > .line')].map(line => line.textContent))
      .toEqual(['const b = 2', long])
    expect(view.container.querySelector('code > .line span[style]')).not.toBeNull()
  })

  it('cancels a queued slice when the view unmounts before it runs', () => {
    // The fallback scheduler owns a timeout; unmounting before it fires clears it.
    const view = render(<CodeBlock code={['const a = 1', 'x'.repeat(1_001)].join('\n')} lang="ts" lineNumbers />)
    view.unmount()
  })

  it('schedules its slices through requestIdleCallback and cancels a queued one on unmount', async () => {
    const queued: (() => void)[] = []
    const cancelIdle = vi.fn()
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => {
      queued.push(callback)
      return queued.length
    })
    vi.stubGlobal('cancelIdleCallback', cancelIdle)
    try {
      const code = ['const first = 1', 'x'.repeat(1_001), 'const last = 3'].join('\n')
      const view = render(<CodeBlock code={code} lang="ts" lineNumbers />)
      // The idle scheduler accepted the first slice instead of running it inline.
      expect(queued).toHaveLength(1)
      await act(async () => { queued.shift()?.() })
      // Progress asks for the next slice, which is still waiting when the view goes away.
      expect(queued.length).toBeGreaterThan(0)
      const stale = queued.at(-1)
      view.unmount()
      expect(cancelIdle).toHaveBeenCalled()
      // A callback the browser already handed out after unmount does nothing.
      await act(async () => { stale?.() })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
