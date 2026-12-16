import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import css from './ChatSearch.module.css'

interface ChatSearchProps {
  /** The scrollable list element to search within. */
  listRef: React.RefObject<HTMLDivElement | null>
  onClose: () => void
  /** Chat translator, so the bar reads like the rest of the conversation. */
  t: ChatViewSlotProps['t']
}

/** Collect every visible anchor row from the list and return matched indices. */
function findMatches(list: HTMLElement, query: string): HTMLElement[] {
  if (query.trim() === '') return []
  const q = query.toLowerCase()
  const rows = Array.from(
    list.querySelectorAll<HTMLElement>('[data-chat-anchor-key]:not([hidden])'),
  )
  return rows.filter((row) => {
    // jsdom leaves `innerText` unimplemented, so the rendered text falls back to `textContent`.
    const text = row.innerText || row.textContent || ''
    return text.toLowerCase().includes(q)
  })
}

/**
 * Floating search bar that does case-insensitive substring matching over the
 * rendered chat anchor rows and scrolls to each hit.
 */
export function ChatSearch({ listRef, onClose, t }: ChatSearchProps) {
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<HTMLElement[]>([])
  const [index, setIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  // Focus input on mount.
  useEffect(() => { inputRef.current?.focus() }, [])

  // Close on Escape.
  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); onClose() }
    }
    window.addEventListener('keydown', handler, { capture: true })
    return () => { window.removeEventListener('keydown', handler, { capture: true }) }
  }, [onClose])

  const runSearch = useCallback((q: string) => {
    const list = listRef.current
    if (list === null) { setMatches([]); setIndex(0); return }
    const found = findMatches(list, q)
    setMatches(found)
    setIndex(0)
    found[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [listRef])

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const q = e.target.value
    setQuery(q)
    runSearch(q)
  }

  const navigate = useCallback((direction: 1 | -1): void => {
    if (matches.length === 0) return
    const next = (index + direction + matches.length) % matches.length
    setIndex(next)
    matches[next]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [matches, index])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      navigate(e.shiftKey ? -1 : 1)
    }
  }

  const countLabel = query.trim() === ''
    ? ''
    : matches.length === 0
      ? '0/0'
      : `${index + 1}/${matches.length}`

  return (
    <div className={css.overlay} role="search">
      <input
        ref={inputRef}
        className={css.input}
        type="text"
        placeholder={t('search.placeholder')}
        value={query}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        aria-label={t('search.aria')}
      />
      <span className={css.count} aria-live="polite">{countLabel}</span>
      <div className={css.divider} />
      <button
        type="button"
        className={css.navBtn}
        title={t('search.previousHint')}
        disabled={matches.length === 0}
        onClick={() => { navigate(-1) }}
        aria-label={t('search.previous')}
      >
        ↑
      </button>
      <button
        type="button"
        className={css.navBtn}
        title={t('search.nextHint')}
        disabled={matches.length === 0}
        onClick={() => { navigate(1) }}
        aria-label={t('search.next')}
      >
        ↓
      </button>
      <div className={css.divider} />
      <button
        type="button"
        className={css.closeBtn}
        title={t('search.closeHint')}
        onClick={onClose}
        aria-label={t('search.close')}
      >
        ✕
      </button>
    </div>
  )
}
