/**
 * Deciding how `browser_fill_form` sets each field, from what the latest view says the element is.
 * Kept apart from the tool so the choice can be tested without a browser.
 * @module @eddym06/traceagent-tool-browser/src/fill-form
 */

import type { Elem } from './observe.ts'

/** The most fields one call may set; a longer form takes a second call. */
export const MAX_FORM_FIELDS = 40

/** One field the model asks to set. */
export interface FormField {
  readonly id: number
  readonly value: string
}

/** How one field gets its value: typed in, ticked on or off, or picked from a select list. */
export type FieldStep =
  | { readonly kind: 'fill'; readonly text: string }
  | { readonly kind: 'check'; readonly on: boolean }
  | { readonly kind: 'select'; readonly option: string }

const ON = new Set(['true', 'on', 'yes', 'checked', '1', 'sí', 'si'])
const OFF = new Set(['false', 'off', 'no', 'unchecked', '0'])
const TEXT_ROLES = new Set(['textbox', 'searchbox', 'spinbutton', 'slider'])

/**
 * How to set one field to the value asked for.
 * @param elem - the element as the latest view lists it.
 * @param value - the value the model gave.
 * @returns the step to take, or an explanation of why this field cannot be set this way.
 */
export function planField(elem: Elem, value: string): FieldStep | { readonly error: string } {
  const label = `[${String(elem.id)}]`
  if (elem.disabled === true) return { error: `${label} is disabled.` }
  if (elem.role === 'file') return { error: `${label} is a file picker; use browser_upload for it.` }
  if (elem.role === 'checkbox' || elem.role === 'switch' || elem.role === 'menuitemcheckbox') {
    const word = value.trim().toLowerCase()
    if (ON.has(word)) return { kind: 'check', on: true }
    if (OFF.has(word)) return { kind: 'check', on: false }
    return { error: `${label} is a checkbox; give "true" or "false", not "${value.slice(0, 30)}".` }
  }
  if (elem.role === 'radio' || elem.role === 'menuitemradio') {
    if (OFF.has(value.trim().toLowerCase())) return { error: `${label} is a radio button; pick another option in its group instead of turning this one off.` }
    return { kind: 'check', on: true }
  }
  if (elem.role === 'combobox' && elem.tag === 'select') return { kind: 'select', option: value }
  if (elem.readOnly === true) return { error: `${label} is read-only.` }
  if (TEXT_ROLES.has(elem.role) || elem.role === 'combobox') return { kind: 'fill', text: value }
  return { error: `${label} is a ${elem.role}, not a field; use browser_click for it.` }
}
