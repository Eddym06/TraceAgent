import type { ReactNode } from 'react'
import { LOGOS } from './logos.ts'
import css from './Marketplace.module.css'

/**
 * Tile with the logo of a connector, or its initial when there is none.
 * @param props.id - connector id or MCP server name.
 * @param props.name - name the initial comes from.
 * @param props.large - whether it heads the information window.
 * @returns the tile, hidden from assistive technology because the name is always beside it.
 */
export function ConnectorLogo({ id, name, large = false }: { id: string; name: string; large?: boolean }): ReactNode {
  const logo = Object.hasOwn(LOGOS, id) ? LOGOS[id as keyof typeof LOGOS] : undefined
  return (
    <span className={css.logo} data-large={large || undefined} aria-hidden="true">
      {logo === undefined
        ? <span className={css.initial}>{name.slice(0, 1).toUpperCase()}</span>
        : <svg viewBox="0 0 24 24" style={{ color: logo.color }}><path d={logo.path} fill="currentColor" /></svg>}
    </span>
  )
}
