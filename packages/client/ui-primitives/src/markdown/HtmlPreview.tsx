import { useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { previewDocument } from './html-source.ts'
import css from './HtmlPreview.module.css'

/** Localized copy of the preview chrome; arrives through props because this package is cordis-free. */
export interface HtmlPreviewLabels {
  /** Accessible name of the play button on the code block. */
  run: string
  /** Title of the preview window and accessible name of its frame. */
  title: string
  reload: string
  expand: string
  collapse: string
  close: string
}

/** Milliseconds the preview takes to fold away before it unmounts. */
const EXIT_MS = 360

export interface HtmlPreviewProps {
  /** The HTML to run. */
  html: string
  labels: HtmlPreviewLabels
  /** Called once the preview has folded away. */
  onClose: () => void
}

function motionReduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/**
 * A small browser window under a code block that runs the block's HTML. The page
 * lives in a sandboxed frame with no access to the app's origin and a policy that
 * blocks every outgoing request; it unrolls open and folds shut, can be reloaded,
 * and can be enlarged.
 * @param props - the HTML, the localized labels and the close callback.
 * @returns the preview window.
 */
export function HtmlPreview({ html, labels, onClose }: HtmlPreviewProps) {
  const document_ = useMemo(() => previewDocument(html), [html])
  const [run, setRun] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [open, setOpen] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  // Mounting closed and opening on the next frame is what lets the unroll transition.
  useEffect(() => {
    const frame = requestAnimationFrame(() => { setOpen(true) })
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer.current)
    }
  }, [])

  const close = (): void => {
    if (motionReduced()) {
      onClose()
      return
    }
    setOpen(false)
    timer.current = window.setTimeout(onClose, EXIT_MS)
  }

  return (
    <div className={css.reveal} data-open={open || undefined} data-html-preview>
      <div className={css.revealInner}>
        <div className={clsx(css.frame, expanded && css.expanded)}>
          <div className={css.bar}>
            <span className={css.dots} aria-hidden="true"><i /><i /><i /></span>
            <span className={css.title}>{labels.title}</span>
            <span className={css.actions}>
              <button
                type="button"
                className={css.iconButton}
                aria-label={labels.reload}
                title={labels.reload}
                onClick={() => { setRun(count => count + 1) }}
              >
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path d="M13 8a5 5 0 1 1-1.6-3.7" {...stroke} />
                  <path d="M13.2 2.6v2.7h-2.7" {...stroke} />
                </svg>
              </button>
              <button
                type="button"
                className={css.iconButton}
                aria-label={expanded ? labels.collapse : labels.expand}
                aria-pressed={expanded}
                title={expanded ? labels.collapse : labels.expand}
                onClick={() => { setExpanded(value => !value) }}
              >
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  {expanded
                    ? <path d="M6.5 2.5v4h-4M9.5 13.5v-4h4" {...stroke} />
                    : <path d="M2.5 6.5v-4h4M13.5 9.5v4h-4" {...stroke} />}
                </svg>
              </button>
              <button
                type="button"
                className={css.iconButton}
                aria-label={labels.close}
                title={labels.close}
                onClick={close}
              >
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path d="M4 4l8 8M12 4l-8 8" {...stroke} />
                </svg>
              </button>
            </span>
          </div>
          <div className={css.viewport}>
            <iframe
              key={run}
              className={css.page}
              title={labels.title}
              sandbox="allow-scripts allow-forms allow-modals"
              referrerPolicy="no-referrer"
              srcDoc={document_}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
