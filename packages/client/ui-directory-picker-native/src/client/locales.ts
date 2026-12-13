/** `directory-picker-native` namespace dictionaries. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'directory-picker-native'

/** English dictionary (the key-set source of truth). */
export const en = {
  'waiting': 'Waiting for the file explorer…',
  'retry': 'Retry',
  'cancel': 'Cancel',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'waiting': 'Esperando al explorador de archivos…',
  'retry': 'Reintentar',
  'cancel': 'Cancelar',
}

/** Key domain of the `directory-picker-native` namespace (en is the source of truth). */
export type DirectoryPickerNativeKey = keyof typeof en
