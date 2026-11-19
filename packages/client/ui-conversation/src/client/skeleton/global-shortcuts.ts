import type { ConversationSlotProps } from '../contract/slots.ts'

/** Locale key of a shortcut's label in the conversation dictionary. */
type LabelKey = Parameters<ConversationSlotProps['t']>[0]

/** Shortcuts the Conversation shell handles on `window`. */
export type GlobalShortcutId = 'palette' | 'newSession' | 'help'

/** One keyboard shortcut: how it is shown in the palette and, for shell shortcuts, how it is matched. */
export interface GlobalShortcut {
  readonly keys: string
  readonly labelKey: LabelKey
  /** Present only for shortcuts this shell handles; absent entries are reference-only (another surface owns the key). */
  readonly handle?: { readonly id: GlobalShortcutId; readonly matches: (event: KeyboardEvent) => boolean }
}

/**
 * Whether the key event happened while the user was typing.
 * @param event - the keyboard event.
 * @returns true for an input, a textarea, a select or a contenteditable target.
 */
function isTyping(event: KeyboardEvent): boolean {
  const target = event.target
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

const plain = (event: KeyboardEvent): boolean => !event.ctrlKey && !event.metaKey && !event.altKey

/**
 * The shortcut table, the single source for the shell's key handler and for the palette's reference list.
 * Ctrl+F, Ctrl+Enter and Esc are handled by the chat search, the composer and each overlay, so they are listed only.
 */
export const GLOBAL_SHORTCUTS: readonly GlobalShortcut[] = [
  {
    keys: 'Ctrl+K',
    labelKey: 'palette.shortcut.openPalette',
    handle: { id: 'palette', matches: event => (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' },
  },
  {
    keys: 'Alt+N',
    labelKey: 'palette.shortcut.newSession',
    // `code`, not `key`: Alt+N types a different character on macOS keyboards.
    handle: { id: 'newSession', matches: event => event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'KeyN' },
  },
  {
    keys: '?',
    labelKey: 'palette.shortcut.help',
    handle: { id: 'help', matches: event => event.key === '?' && plain(event) && !isTyping(event) },
  },
  { keys: 'Ctrl+F', labelKey: 'palette.shortcut.searchHistory' },
  { keys: 'Ctrl+Enter', labelKey: 'palette.shortcut.sendMessage' },
  { keys: 'Esc', labelKey: 'palette.shortcut.closeOverlay' },
]

/**
 * Find the shell shortcut a key event triggers.
 * @param event - the keyboard event.
 * @returns the shortcut id, or undefined when the event matches none.
 */
export function matchGlobalShortcut(event: KeyboardEvent): GlobalShortcutId | undefined {
  for (const shortcut of GLOBAL_SHORTCUTS) {
    if (shortcut.handle?.matches(event) === true) return shortcut.handle.id
  }
  return undefined
}
