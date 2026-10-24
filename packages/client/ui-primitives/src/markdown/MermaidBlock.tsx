import { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react'
import { writeClipboard } from '../clipboard.ts'
import { CodeBlock } from './CodeBlock.tsx'
import css from './MermaidBlock.module.css'

export interface MermaidBlockProps {
  /** Mermaid diagram source. */
  code: string
  /** Copy-button idle label (copies the diagram source). */
  copyLabel: string
  /** Copy-button label during the post-copy confirmation window. */
  copiedLabel: string
  /** Language badge shown above the diagram. */
  label: string
}

/** The one Mermaid module, imported on first use so pages without a diagram never load it. */
type MermaidApi = typeof import('mermaid').default

let mermaidModule: Promise<MermaidApi> | undefined
/** Renders run one at a time: Mermaid keeps global configuration and a shared scratch node. */
let renderQueue: Promise<unknown> = Promise.resolve()

function loadMermaid(): Promise<MermaidApi> {
  mermaidModule ??= import('mermaid').then(module => module.default)
  return mermaidModule
}

/** Render one diagram to an SVG string, or reject when the source does not parse. */
function renderDiagram(id: string, code: string, dark: boolean): Promise<string> {
  const job = renderQueue.then(async () => {
    const mermaid = await loadMermaid()
    mermaid.initialize({
      startOnLoad: false,
      // Strict mode sanitizes labels and disables click handlers in the diagram.
      securityLevel: 'strict',
      theme: dark ? 'dark' : 'neutral',
      fontFamily: 'inherit',
    })
    await mermaid.parse(code)
    const { svg } = await mermaid.render(id, code)
    return svg
  })
  renderQueue = job.catch(() => undefined)
  return job
}

function subscribeTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
  return () => { observer.disconnect() }
}

function readDark(): boolean {
  return document.body.hasAttribute('data-ds-dark-theme')
}

type DiagramState =
  | { readonly status: 'pending' }
  | { readonly status: 'ready'; readonly svg: string }
  | { readonly status: 'failed' }

/**
 * A settled ```` ```mermaid ```` fence drawn as a diagram. While the diagram is
 * pending, and when its source does not parse, the fence stays a normal code
 * block so the text is never lost.
 * @param props - the diagram source and copy labels.
 * @returns the diagram, or the code block fallback.
 */
export function MermaidBlock({ code, copyLabel, copiedLabel, label }: MermaidBlockProps) {
  const dark = useSyncExternalStore(subscribeTheme, readDark, () => false)
  // React ids contain colons, which are not valid in the element ids Mermaid builds selectors from.
  const id = `mmd-${useId().replaceAll(/[^\w-]/g, '')}`
  const [state, setState] = useState<DiagramState>({ status: 'pending' })
  const [copied, setCopied] = useState(false)
  const source = code.endsWith('\n') ? code.slice(0, -1) : code

  useEffect(() => {
    let live = true
    setState({ status: 'pending' })
    renderDiagram(id, source, dark).then(
      (svg) => { if (live) setState({ status: 'ready', svg }) },
      () => { if (live) setState({ status: 'failed' }) },
    )
    return () => { live = false }
  }, [id, source, dark])

  const onCopy = useCallback(() => {
    if (copied) return
    void writeClipboard(source).then((ok) => {
      if (!ok) return
      setCopied(true)
      window.setTimeout(() => { setCopied(false) }, 1000)
    })
  }, [copied, source])

  if (state.status !== 'ready') {
    return <CodeBlock code={code} lang="mermaid" copyLabel={copyLabel} copiedLabel={copiedLabel} />
  }
  return (
    <figure className={css.block} data-mermaid-block>
      <div className={css.banner}>
        <span className={css.label}>{label}</span>
        <button type="button" className={css.copy} onClick={onCopy}>
          {copied ? copiedLabel : copyLabel}
        </button>
      </div>
      {/* Mermaid's strict security level sanitizes the SVG it returns; no other text reaches this node. */}
      <div className={css.diagram} dangerouslySetInnerHTML={{ __html: state.svg }} />
    </figure>
  )
}
