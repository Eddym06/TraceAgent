/** `settings.locale` namespace dictionaries (the Language row's copy). */

/** English dictionary and key-set source of truth. */
export const en = {
  'language.title': 'Language',
} satisfies Record<string, string>

/** The settings.locale namespace key union. */
export type SettingsLocaleKey = keyof typeof en

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<SettingsLocaleKey, string> = {
  'language.title': 'Idioma',
}
