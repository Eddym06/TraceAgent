/** Dictionaries of the drawing card. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'widget'

/** English text of the widget's labels. */
export const en = {
  'frame.title': 'Drawing: {title}',
} as const

/** Keys of the card's dictionary. */
export type WidgetKey = keyof typeof en

/** Spanish text of the widget's labels. */
export const es: Readonly<Record<WidgetKey, string>> = {
  'frame.title': 'Dibujo: {title}',
}
