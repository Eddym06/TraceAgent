import type { SendButtonAnimation } from '../../submission-settings.ts'
import css from './InputBar.module.css'

/** Solid Stop square icon used inside the working button (or revealed on hover). */
export function StopSquareIcon() {
  return (
    <svg className={css.stopIcon} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect x="3" y="3" width="10" height="10" rx="3" fill="currentColor" />
    </svg>
  )
}

/**
 * Inner visual content of the working Stop button for the chosen animation preset.
 * @param props.style - active animation preset.
 * @returns the animated interior + hover Stop icon.
 */
export function WorkingButtonContent({ style }: { readonly style: SendButtonAnimation }) {
  switch (style) {
    case 'matrix':
      return (
        <>
          <span className={css.workMatrix} aria-hidden="true">
            {Array.from({ length: 9 }, (_, index) => <i key={index} />)}
          </span>
          <StopSquareIcon />
        </>
      )
    case 'equalizer':
    case 'fusion':
      return (
        <>
          <span className={css.workEq} aria-hidden="true"><i /><i /><i /></span>
          <StopSquareIcon />
        </>
      )
    case 'prism':
      return (
        <>
          <span className={css.workPrism} aria-hidden="true"><i /><i /><i /><i /></span>
          <StopSquareIcon />
        </>
      )
    case 'double-orbit':
      return <StopSquareIcon />
    /* v8 ignore next 4 -- closed union exhaustiveness guard */
    default: {
      const unreachable: never = style
      throw new Error(`unknown send button animation: ${String(unreachable)}`)
    }
  }
}
