/** Dictionaries of the drawing card. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'widget'

export const en = {
  'frame.title': 'Drawing: {title}',
} as const

/** Keys of the card's dictionary. */
export type WidgetKey = keyof typeof en

export const es: Readonly<Record<WidgetKey, string>> = {
  'frame.title': 'Dibujo: {title}',
}
