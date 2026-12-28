import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, ReactNode, Ref } from 'react'
import clsx from 'clsx'
import { writeClipboard } from '../clipboard.ts'
import { HtmlPreview, type HtmlPreviewLabels } from './HtmlPreview.tsx'
import { isHtmlSource } from './html-source.ts'
import {
  ProgressiveHighlightSession, StreamingHighlightSession, grammarLoadCount, highlightToHtml, highlightable,
  subscribeGrammarLoaded,
} from './highlight.ts'
import type { HighlightSpan, ProgressiveLine, StreamingHighlightFrame } from './highlight.ts'
import { useViewportHighlighting } from './useViewportHighlighting.ts'
import css from './CodeBlock.module.css'

/** Terminal command runner wired by the host chat view when a fence holds a shell command. */
export interface TerminalCommandRunner {
  /** Localized label for the run button (e.g. "Run" / "Ejecutar"). */
  readonly runLabel: string
  /** Localized badge label when the fence omits an info string. */
  readonly badgeLabel?: string | undefined
  /** Localized accessible name of the command editor when the fence omits an info string. */
  readonly editorLabel?: string | undefined
  /** Execute the trimmed terminal command in terminal-dynamics. */
  readonly onRun: (command: string) => void
}

const TERMINAL_FENCE_LANGS = new Set([
  'bash', 'sh', 'zsh', 'shell', 'console', 'terminal', 'powershell', 'pwsh', 'cmd', 'bat',
])

/** Whether a markdown fence language tag represents a terminal command. */
export function isTerminalCommandLang(lang: string | undefined): boolean {
  if (lang === undefined) return false
  return TERMINAL_FENCE_LANGS.has(lang.trim().toLowerCase())
}

export interface CodeBlockProps {
  /** The source text, rendered verbatim (trailing newline trimmed for display). */
  code: string
  /** Grammar hint (markdown fence info string or a fixed caller id); unknown = plain. */
  lang?: string | undefined
  /**
   * The code is still growing (a streaming markdown fence): highlight through
   * a per-instance {@link StreamingHighlightSession}, which re-tokenizes only
   * appended text and keeps completed line groups (and DOM) untouched. The
   * caller must keep the component instance stable across growth (a
   * stream-stable React key); an unchanged streamed fence also retains that
   * tree when it settles. Cold settled callers get shiki's HTML.
   */
  streaming?: boolean | undefined
  /** Extra class merged onto the wrapper (callers position; this component draws). */
  className?: string | undefined
  /** Ref for the stable source-content wrapper, for owners that use it as a scrollport. */
  contentRef?: Ref<HTMLDivElement> | undefined
  /** Show a numbered gutter without adding numbers to copied source. Defaults to false. */
  lineNumbers?: boolean | undefined
  /** Copy-button idle label; the owner passes localized copy (this package is cordis-free, so copy arrives via props). */
  copyLabel: string
  /** Copy-button label during the post-copy confirmation window. */
  copiedLabel: string
  /**
   * Localized preview chrome. When given, a settled HTML fence gets a play button
   * beside Copy that opens the fence in a sandboxed preview window under the code;
   * without it no preview is offered.
   */
  htmlPreview?: HtmlPreviewLabels | undefined
  /**
   * Terminal command runner. When given, a settled shell/terminal fence is
   * marked as terminal code and gets a Run button beside Copy.
   */
  terminalRun?: TerminalCommandRunner | undefined
}

/**
 * The `pre` attributes shiki's HTML arm emits for the css-variables theme,
 * mirrored so the streaming arm's tree is interchangeable with the settled
 * swap (`tests/streaming-code-block.client.spec.tsx` pins the two arms'
 * parity).
 */
const SHIKI_PRE_PROPS = {
  className: 'shiki css-variables',
  style: { backgroundColor: 'var(--shiki-background)', color: 'var(--shiki-foreground)' },
  tabIndex: 0,
} as const

/** Stroke style shared by the banner's line icons. */
const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** Completed-line group size; React reconciles groups while the DOM remains line-for-line identical. */
const STREAMING_LINE_GROUP_SIZE = 32

function renderLine(line: readonly HighlightSpan[], index: number): ReactNode {
  return (
    <Fragment key={index}>
      {index > 0 && '\n'}
      <span className="line">
        {line.map((span, spanIndex) => <span key={spanIndex} style={span.style}>{span.text}</span>)}
      </span>
    </Fragment>
  )
}

/** One source line of the progressive view: coloured runs, or its plain text. */
function renderProgressiveLine(spans: ProgressiveLine, text: string, index: number): ReactNode {
  if (spans === undefined) {
    return (
      <Fragment key={index}>
        {index > 0 && '\n'}
        <span className="line">{text}</span>
      </Fragment>
    )
  }
  return renderLine(spans, index)
}

/** Group one line range of the progressive view; the group's start is its stable key. */
function progressiveGroup(
  from: number, lines: readonly string[], highlighted: readonly ProgressiveLine[],
): ReactNode {
  const slice = lines.slice(from, Math.min(from + STREAMING_LINE_GROUP_SIZE, lines.length))
  const nodes = slice.map((text, offset) => renderProgressiveLine(highlighted[from + offset], text, from + offset))
  return <Fragment key={from}>{nodes}</Fragment>
}

/** Run `callback` when the browser is idle, falling back to the next task. */
function scheduleIdle(callback: () => void): () => void {
  const idle = (globalThis as {
    requestIdleCallback?: (run: () => void, options?: { timeout: number }) => number
  }).requestIdleCallback
  if (idle === undefined) {
    const timer = window.setTimeout(callback, 0)
    return () => { window.clearTimeout(timer) }
  }
  const handle = idle(callback, { timeout: 250 })
  const cancel = (globalThis as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback
  return () => { cancel?.(handle) }
}

/** Line groups the progressive view has assembled, and what they reflect. */
interface ProgressiveCache {
  generation: number
  groups: ReactNode[]
  /** Source line count the groups cover. */
  lines: number
  /** Highlighted line count the groups reflect. */
  highlighted: number
}

export function CodeBlock({
  code, lang, streaming, className, contentRef, lineNumbers = false, copyLabel, copiedLabel, htmlPreview, terminalRun,
}: CodeBlockProps) {
  const trimmed = code.endsWith('\n') ? code.slice(0, -1) : code
  const sourceLines = useMemo(() => trimmed.split('\n'), [trimmed])
  const rootRef = useRef<HTMLDivElement>(null)
  const highlighting = useViewportHighlighting(rootRef, lang)
  // A numbered view past the synchronous ceilings is coloured across idle
  // frames instead of left plain: the whole file still gets its tokens, but no
  // single frame pays for more than one bounded slice.
  const synchronous = useMemo(() => highlightable(trimmed), [trimmed])
  const progressive = lineNumbers && highlighting && !synchronous
  const progressiveRef = useRef<ProgressiveHighlightSession | null>(null)
  const progressiveCacheRef = useRef<ProgressiveCache | null>(null)
  const [highlightTick, setHighlightTick] = useState(0)
  // Re-render when a lazy grammar finishes loading, so a fence that showed plain
  // text while its language's grammar imported picks up highlighting. The
  // snapshot value is opaque; only its change across renders drives the memo.
  const loaded = useSyncExternalStore(subscribeGrammarLoaded, grammarLoadCount, grammarLoadCount)
  // Streaming state lives in refs mutated inside the memo (the MarkdownText
  // streaming-cache pattern): the session's caches carry across chunks only
  // because the owner keys this instance stably while the fence grows.
  const sessionRef = useRef<StreamingHighlightSession | null>(null)
  const lineCacheRef = useRef<{
    code: string
    lang: string | undefined
    generation: number
    frame: StreamingHighlightFrame
    groups: ReactNode[]
    pending: ReactNode[]
    nextLine: number
    body: ReactNode
  } | null>(null)
  const settledRef = useRef(false)
  // Colour a large numbered source one bounded slice at a time, always
  // resuming from the session's grammar state, so no idle callback blocks a
  // frame and an appended page keeps the prefix it already coloured.
  useEffect(() => {
    if (!progressive) return
    const session = progressiveRef.current ??= new ProgressiveHighlightSession()
    session.prepare(trimmed, lang)
    let cancelled = false
    let cancel: (() => void) | undefined
    const run = (): void => {
      cancel = undefined
      if (cancelled) return
      const more = session.step()
      setHighlightTick(tick => tick + 1)
      if (more) cancel = scheduleIdle(run)
    }
    cancel = scheduleIdle(run)
    return () => {
      cancelled = true
      cancel?.()
    }
  }, [progressive, trimmed, lang, loaded])
  const streamedBody = useMemo(() => {
    if (progressive) return undefined
    if (!highlighting) {
      sessionRef.current = null
      lineCacheRef.current = null
      settledRef.current = false
      return undefined
    }
    if (streaming !== true) {
      const previous = lineCacheRef.current
      if (previous !== null && previous.code === trimmed && previous.lang === lang) {
        settledRef.current = true
        return previous.body
      }
      sessionRef.current = null
      lineCacheRef.current = null
      settledRef.current = true
      return undefined
    }
    if (settledRef.current) {
      sessionRef.current = null
      lineCacheRef.current = null
      settledRef.current = false
    }
    sessionRef.current ??= new StreamingHighlightSession()
    const frame = sessionRef.current.updateFrame(trimmed, lang)
    if (frame === undefined) {
      lineCacheRef.current = null
      return undefined
    }
    const previous = lineCacheRef.current
    if (previous?.frame === frame && previous.code === trimmed && previous.lang === lang) {
      return previous.body
    }
    const sameGeneration = previous?.generation === frame.generation
    const groups = sameGeneration ? [...previous.groups] : []
    let pending = sameGeneration ? [...previous.pending] : []
    let nextLine = sameGeneration ? previous.nextLine : 0
    for (const line of frame.appended) {
      pending.push(renderLine(line, nextLine))
      nextLine += 1
      if (pending.length !== STREAMING_LINE_GROUP_SIZE) continue
      const start = nextLine - pending.length
      groups.push(<Fragment key={start}>{pending}</Fragment>)
      pending = []
    }
    const tail = frame.tail.map((line, index) => renderLine(line, nextLine + index))
    const tailGroup = <Fragment key={nextLine - pending.length}>{[...pending, ...tail]}</Fragment>
    const body = <pre {...SHIKI_PRE_PROPS}><code>{groups}{tailGroup}</code></pre>
    lineCacheRef.current = {
      code: trimmed, lang, generation: frame.generation, frame, groups, pending, nextLine, body,
    }
    return body
  }, [streaming, highlighting, trimmed, lang, loaded])
  const progressiveBody = useMemo(() => {
    if (!progressive) return undefined
    const session = progressiveRef.current
    if (session === null) return undefined
    const highlighted = session.highlighted
    const generation = session.currentGeneration
    const previous = progressiveCacheRef.current
    const cache: ProgressiveCache = previous !== null && previous.generation === generation
      ? previous
      : { generation, groups: [], lines: 0, highlighted: 0 }
    progressiveCacheRef.current = cache
    const lineCount = sourceLines.length
    const groupCount = Math.ceil(lineCount / STREAMING_LINE_GROUP_SIZE)
    if (cache.lines !== lineCount) {
      // A new page: keep the groups that still describe their lines and rebuild
      // from the one holding the old tail, so an append costs only new lines.
      for (let group = Math.floor(cache.lines / STREAMING_LINE_GROUP_SIZE); group < groupCount; group++) {
        cache.groups[group] = progressiveGroup(group * STREAMING_LINE_GROUP_SIZE, sourceLines, highlighted)
      }
      cache.groups.length = groupCount
      cache.lines = lineCount
    }
    if (cache.highlighted !== highlighted.length) {
      // Only the groups whose lines just gained tokens are rebuilt; every other
      // group keeps its element identity, so React skips its subtree.
      const first = Math.floor(cache.highlighted / STREAMING_LINE_GROUP_SIZE)
      const last = Math.ceil(highlighted.length / STREAMING_LINE_GROUP_SIZE) - 1
      for (let group = first; group <= last && group < groupCount; group++) {
        cache.groups[group] = progressiveGroup(group * STREAMING_LINE_GROUP_SIZE, sourceLines, highlighted)
      }
      cache.highlighted = highlighted.length
    }
    return <pre {...SHIKI_PRE_PROPS}><code>{[...cache.groups]}</code></pre>
  }, [progressive, sourceLines, highlightTick, trimmed, lang])
  const html = useMemo(
    () => (highlighting && !progressive && streaming !== true && streamedBody === undefined
      ? highlightToHtml(trimmed, lang)
      : undefined),
    [streaming, highlighting, progressive, streamedBody, trimmed, lang, loaded],
  )
  const [copied, setCopied] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editedCode, setEditedCode] = useState<string | null>(null)
  // A fence that is still streaming is not a page yet; only settled HTML can run.
  const previewable = htmlPreview !== undefined && streaming !== true && isHtmlSource(lang, trimmed)
  const running = previewable && previewing
  const runnableTerminal = terminalRun !== undefined && streaming !== true && isTerminalCommandLang(lang) && trimmed.trim() !== ''
  const activeCode = runnableTerminal && editedCode !== null ? editedCode : trimmed

  const onCopy = useCallback(() => {
    if (copied) return
    /* v8 ignore next -- both arms always mount a <pre>; activeCode is the
       typed fallback if the DOM shape ever diverges. */
    const text = runnableTerminal ? activeCode : (rootRef.current?.querySelector('pre')?.textContent ?? trimmed)
    void writeClipboard(text).then((ok) => {
      if (ok) setCopied(true)
    })
  }, [copied, trimmed, runnableTerminal, activeCode])
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => { setCopied(false) }, 1000)
    return () => { window.clearTimeout(timer) }
  }, [copied])

  // shiki's HTML output is a static span tree it generated from `code` (no
  // user HTML passes through), the sanctioned innerHTML consumption path per
  // shiki's own docs.
  const body = progressiveBody !== undefined
    ? progressiveBody
    : streamedBody !== undefined
      ? streamedBody
      : html === undefined
        ? (
          <pre className={css.plain}><code>{lineNumbers ? sourceLines.map((line, index) => (
            <Fragment key={index}>{index > 0 && '\n'}<span className="line">{line}</span></Fragment>
          )) : trimmed}</code></pre>
        )
        : (
          <div dangerouslySetInnerHTML={{ __html: html }} />
        )

  return (
    <div ref={rootRef} className={clsx(css.block, 'md-code-block', lineNumbers && css.numbered, className)}
      data-line-numbers={lineNumbers || undefined}
      data-terminal-code={runnableTerminal || undefined}
      style={lineNumbers ? {
        '--dsl-code-block-line-number-width': `${Math.max(2, String(sourceLines.length).length)}ch`,
      } as CSSProperties : undefined}>
      {/* These paired attributes are stable semantic hooks for owner styling and DOM tests. */}
      <div className={css.bannerWrap}>
        <div className={css.banner} data-code-block-banner>
          <div className={css.infostring}>
            {runnableTerminal ? (
              <>
                <svg className={css.terminalIcon} viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                  <path d="M2.5 4.5L6.5 8l-4 3.5M8 11.5h5.5" {...STROKE} />
                </svg>
                <span>{lang ?? terminalRun.badgeLabel ?? ''}</span>
              </>
            ) : lang}
          </div>
          <div className={css.action}>
            {running && (
              <>
                <button
                  type="button"
                  className={css.iconButton}
                  aria-label={htmlPreview.reload}
                  title={htmlPreview.reload}
                  onClick={() => { setReloadKey(count => count + 1) }}
                >
                  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                    <path d="M13 8a5 5 0 1 1-1.6-3.7M13.2 2.6v2.7h-2.7" {...STROKE} />
                  </svg>
                </button>
                <button
                  type="button"
                  className={css.iconButton}
                  aria-label={expanded ? htmlPreview.collapse : htmlPreview.expand}
                  aria-pressed={expanded}
                  title={expanded ? htmlPreview.collapse : htmlPreview.expand}
                  onClick={() => { setExpanded(value => !value) }}
                >
                  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                    <path d={expanded ? 'M6.5 2.5v4h-4M9.5 13.5v-4h4' : 'M2.5 6.5v-4h4M13.5 9.5v4h-4'} {...STROKE} />
                  </svg>
                </button>
              </>
            )}
            {previewable && (
              <button
                type="button"
                className={css.iconButton}
                aria-label={running ? htmlPreview.stop : htmlPreview.run}
                aria-pressed={running}
                title={running ? htmlPreview.stop : htmlPreview.run}
                onClick={() => { setPreviewing(value => !value) }}
              >
                <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                  {running
                    ? <rect x="3.5" y="3.5" width="9" height="9" rx="1.6" fill="currentColor" />
                    : <path d="M4.5 2.6v10.8a.6.6 0 0 0 .92.5l8.4-5.4a.6.6 0 0 0 0-1L5.42 2.1a.6.6 0 0 0-.92.5z" fill="currentColor" />}
                </svg>
              </button>
            )}
            {runnableTerminal && (
              <button
                type="button"
                className={css.runButton}
                data-code-block-run
                aria-label={terminalRun.runLabel}
                title={terminalRun.runLabel}
                onClick={() => { terminalRun.onRun(activeCode) }}
              >
                <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
                  <path d="M4.5 2.6v10.8a.6.6 0 0 0 .92.5l8.4-5.4a.6.6 0 0 0 0-1L5.42 2.1a.6.6 0 0 0-.92.5z" fill="currentColor" />
                </svg>
                <span>{terminalRun.runLabel}</span>
              </button>
            )}
            <button type="button" className={css.copyButton} onClick={onCopy}>
              {copied ? copiedLabel : copyLabel}
            </button>
          </div>
        </div>
      </div>
      <div
        ref={contentRef}
        className={css.content}
        data-code-block-content
        data-code-block-editable={runnableTerminal || undefined}
        onClick={() => { if (runnableTerminal && !editing) setEditing(true) }}
      >
        {running
          ? <HtmlPreview html={trimmed} title={htmlPreview.title} reloadKey={reloadKey} expanded={expanded} />
          : runnableTerminal && editing
            ? (
              <textarea
                data-code-block-editor
                autoFocus
                spellCheck={false}
                value={activeCode}
                rows={Math.max(1, activeCode.split('\n').length)}
                aria-label={lang ?? terminalRun.editorLabel ?? terminalRun.badgeLabel}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  margin: 0,
                  padding: '10px 14px',
                  border: 0,
                  outline: 'none',
                  resize: 'vertical',
                  background: 'transparent',
                  color: 'inherit',
                  fontFamily: 'inherit',
                  fontSize: 'inherit',
                  lineHeight: 'inherit',
                }}
                onChange={(event) => { setEditedCode(event.currentTarget.value) }}
                onBlur={() => { setEditing(false) }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation()
                    setEditing(false)
                  }
                }}
              />
            )
            : runnableTerminal && editedCode !== null
              ? <pre className={css.plain}><code>{editedCode}</code></pre>
              : body}
      </div>
    </div>
  )
}
