import type { ReactNode } from 'react'

/** Stroke paths of the four shipped modes (24px grid); other presets have no glyph of their own. */
const PATHS: Readonly<Record<string, ReactNode>> = {
  agent: (
    <>
      <rect x="5" y="8" width="14" height="11" rx="4" />
      <path d="M12 8V4M9.5 13.5h.01M14.5 13.5h.01M9 16.5h6" />
    </>
  ),
  plan: (
    <>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />
    </>
  ),
  ask: (
    <>
      <path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" />
      <path d="M10 9.5a2 2 0 1 1 3 1.7c-.7.4-1 .8-1 1.5M12 15.2h.01" />
    </>
  ),
  creator: (
    <>
      <path d="M4 20l9-9M13 11l3-3 3 3-3 3z" />
      <path d="M17 3v3M15.5 4.5h3M6 5v2.5M4.75 6.25h2.5M19 15v3M17.5 16.5h3" />
    </>
  ),
}

/**
 * Glyph of one mode.
 * @param props.id - preset id; the four shipped modes have glyphs.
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
