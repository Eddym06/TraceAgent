/** `plan` namespace dictionaries (the composer plan chip's copy). */

/** The plan namespace key union. */
export type PlanKey = keyof typeof en

/** English dictionary (the key-set source of truth). */
export const en = {
  'chip.label': 'Plan',
  'chip.on.aria': 'Plan mode on, press to turn off',
  'chip.on.title': 'Plan mode on — click to turn off (/plan off)',
  'chip.off.aria': 'Plan mode off, press to turn on',
  'chip.off.title': 'Plan mode off — click to turn on (/plan)',
  'chip.exitFailed': 'Failed to exit plan mode',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'chip.label': 'Plan',
  'chip.on.aria': 'Modo plan activado; pulsa para desactivarlo',
  'chip.on.title': 'Modo plan activado: haz clic para desactivarlo (/plan off)',
  'chip.off.aria': 'Modo plan desactivado; pulsa para activarlo',
  'chip.off.title': 'Modo plan desactivado: haz clic para activarlo (/plan)',
  'chip.exitFailed': 'No se pudo salir del modo plan',
}
