/**
 * Before and After of one screen, one over the other: both share the size and the scroll position, so switching
 * changes only what the proposal changes and the eye catches it.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { ProposalCapture, ProposalSide, ProposalView } from '@eddym06/traceagent-change-proposals/types'
import type { ProposalBodyProps } from './ProposalBody.tsx'
import css from './Pictures.module.css'

const SIDES = ['before', 'after'] as const

function sourceOf({ mediaType, data }: ProposalCapture): string {
  return `data:${mediaType};base64,${data}`
}

/**
 * Render both pictures and show one.
 * @param props.load - reads one picture; asked once per side.
 * @param props.page - path of the page, for the pictures' descriptions.
 * @param props.view - screen the pictures were taken at.
 * @param props.side - version to show.
 * @param props.onSide - called when an arrow key asks for a version.
 * @param props.t - the package's translator.
 * @returns the scrolling picture area.
 */
export function Pictures({ load, page, view, side, onSide, t }: {
  readonly load: (side: ProposalSide) => Promise<ProposalCapture>
  readonly page: string
  readonly view: ProposalView
  readonly side: ProposalSide
  readonly onSide: (side: ProposalSide) => void
  readonly t: ProposalBodyProps['t']
}): ReactNode {
  const [sources, setSources] = useState<Record<ProposalSide, string> | 'failed' | undefined>(undefined)
  const area = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let current = true
    Promise.all(SIDES.map(load)).then(
      ([before, after]) => {
        if (current) setSources({ before: sourceOf(before as ProposalCapture), after: sourceOf(after as ProposalCapture) })
      },
      () => { if (current) setSources('failed') },
    )
    return () => { current = false }
    // The parent mounts this component anew for every proposal and screen, so what `load` reads never changes.
  }, [])
  const shown = typeof sources === 'object'
  useLayoutEffect(() => {
    if (area.current === null || sheet.current === null || view.changedFrom === undefined) return
    // Start where the change is, with some of the page above it.
    const change = view.changedFrom / view.width * sheet.current.clientWidth
    area.current.scrollTop = Math.max(0, change - area.current.clientHeight / 4)
  }, [shown])
  if (!shown) return <div className={css.area}><p className={css.hint}>{t(sources === 'failed' ? 'picture.failed' : 'picture.loading')}</p></div>
  const switchSide = (event: KeyboardEvent): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    onSide(event.key === 'ArrowLeft' ? 'before' : 'after')
  }
  return (
    <div ref={area} className={css.area} role="group" aria-label={t('side.hint')} tabIndex={0} onKeyDown={switchSide}>
      <div ref={sheet} className={css.sheet} style={{ maxWidth: view.width }}>
        {SIDES.map(name => (
          <img
            key={name}
            className={css.picture}
            data-shown={name === side}
            aria-hidden={name !== side}
            src={sources[name]}
            width={view.width}
            height={view.heights[name]}
            alt={t('picture', { side: t(`side.${name}`), page, screen: t(`screen.${view.name}`).toLowerCase() })}
          />
        ))}
      </div>
      <span className={css.announced} role="status">{t(`side.${side}`)}</span>
    </div>
  )
}
