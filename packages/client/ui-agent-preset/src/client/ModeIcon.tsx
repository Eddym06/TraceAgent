import type { ReactNode } from 'react'

/** Stroke paths of the shipped modes (24px grid); other presets have no glyph of their own. */
const PATHS: Readonly<Record<string, ReactNode>> = {
  agent: (
    <>
      <rect x="5" y="8" width="14" height="11" rx="4" />
      <path d="M12 8V4M9.5 13.5h.01M14.5 13.5h.01M9 16.5h6" />
    </>
  ),
  // A raised hand: it stops to ask.
  manual: (
    <path d="M8 13V6a1.5 1.5 0 0 1 3 0v5-6.5a1.5 1.5 0 0 1 3 0V11V6a1.5 1.5 0 0 1 3 0v6V9.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1a6 6 0 0 1-4.600-2.200L4 15a1.600 1.600 0 0 1 2.400-2.100L8 14.500z" />
  ),
  // A puzzle piece: it builds the plugins TraceAgent is made of.
  creator: (
    <path d="M10 4.500a2 2 0 0 1 4 0V6h3.500A1.500 1.500 0 0 1 19 7.500V11h-1a2 2 0 0 0 0 4h1v3.500a1.500 1.500 0 0 1-1.500 1.500H14v-1a2 2 0 0 0-4 0v1H6.500A1.500 1.500 0 0 1 5 18.500V15h1a2 2 0 0 0 0-4H5V7.500A1.500 1.500 0 0 1 6.500 6H10z" />
  ),
}

/** Stroke paths of the three access levels: open, watched, fenced. */
const ACCESS_PATHS: Readonly<Record<string, ReactNode>> = {
  'full-access': <path d="M13 3L5 13.500h6L10 21l9-11h-6.500z" />,
  'semi-access': (
    <>
      <path d="M2.500 12S6 6 12 6s9.500 6 9.500 6-3.500 6-9.500 6-9.500-6-9.500-6z" />
      <circle cx="12" cy="12" r="2.500" />
    </>
  ),
  'workspace-write': (
    <>
      <path d="M12 3l7.500 3v5.500c0 4.500-3.200 8-7.500 9.500-4.300-1.500-7.500-5-7.500-9.500V6z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
}

/**
 * Glyph of one access level.
 * @param props.access - permission preset name.
 * @returns the svg, or null for a level without a glyph.
 */
export function AccessIcon({ access }: { access: string }): ReactNode {
  const paths = ACCESS_PATHS[access]
  if (paths === undefined) return null
  return (
    <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths}
    </svg>
  )
}

/**
 * Glyph of one mode.
 * @param props.id - preset id; the shipped modes have glyphs.
 * @param props.size - edge in px.
 * @returns the svg, or null for a user-authored preset.
 */
export function ModeIcon({ id, size }: { id: string; size: number }): ReactNode {
  const paths = PATHS[id]
  if (paths === undefined) return null
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths}
    </svg>
  )
}
