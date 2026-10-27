/** Image renderer dictionary keys. */
export type ImagePreviewKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  title: 'Image',
  preview: 'Image preview: {name}',
  loading: 'Opening image…',
  failed: 'This image could not be displayed.',
  unsupported: 'Image preview requires the complete file contents.',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  title: 'Imagen',
  preview: 'Vista previa de la imagen: {name}',
  loading: 'Abriendo la imagen…',
  failed: 'No se pudo mostrar esta imagen.',
  unsupported: 'La vista previa de imágenes requiere el contenido completo del archivo.',
}

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Image preview selection, accessible name, and status text. */
    sidebarImage: ImagePreviewKey
  }
}

// Spanish dictionary; missing keys fall back to English.
export const es: Partial<Record<ImagePreviewKey, string>> = {
  'title': 'Imagen',
  'preview': 'Vista previa de imagen: {name}',
  'loading': 'Abriendo imagen…',
  'failed': 'No se pudo mostrar esta imagen.',
  'unsupported': 'La vista previa de imagen requiere el contenido completo del archivo.',
}
