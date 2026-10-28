import clsx from 'clsx'
import { useMemo } from 'react'
import { previewDocument } from './html-source.ts'
import css from './HtmlPreview.module.css'

/** Localized copy of the preview chrome; arrives through props because this package is cordis-free. */
export interface HtmlPreviewLabels {
  /** Accessible name of the play button that turns the code into a running page. */
  run: string
  /** Accessible name of the same button while the page runs: it turns the page back into code. */
  stop: string
  /** Accessible name of the frame. */
  title: string
  reload: string
  expand: string
  collapse: string
}

export interface HtmlPreviewProps {
  /** The HTML to run. */
  html: string
  /** Accessible name of the frame. */
  title: string
  /** Changing it replaces the frame, which restarts the page. */
  reloadKey: number
  /** Whether the page is shown taller. */
  expanded: boolean
}

/**
 * The page an HTML code block runs, drawn where the code was. It lives in a
 * sandboxed frame with no access to the app's origin and a policy that blocks
 * every outgoing request; the block's own banner carries the controls.
 * @param props - the HTML, its title, the reload key and the size.
 * @returns the viewer.
 */
export function HtmlPreview({ html, title, reloadKey, expanded }: HtmlPreviewProps) {
  const document_ = useMemo(() => previewDocument(html), [html])
  return (
    <div className={clsx(css.viewer, expanded && css.expanded)} data-html-preview>
      <iframe
        key={reloadKey}
        className={css.page}
        title={title}
        sandbox="allow-scripts allow-forms allow-modals"
        referrerPolicy="no-referrer"
        srcDoc={document_}
      />
    </div>
  )
}
