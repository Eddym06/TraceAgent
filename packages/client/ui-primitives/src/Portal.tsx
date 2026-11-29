import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Props for {@link Portal}. */
export interface PortalProps {
  /** Subtree mounted into `document.body` when a DOM is present. */
  children: ReactNode
}

/**
 * Render children into `document.body` so overlays escape ancestor transforms,
 * overflow clipping, and `inert` attributes.
 * @param props - portal props carrying children.
 * @returns portaled element in browser environments, or children inline otherwise.
 */
export function Portal({ children }: PortalProps): ReactNode {
  return typeof document === 'undefined' ? children : createPortal(children, document.body)
}
