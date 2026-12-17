/** Video renderer dictionary keys. */
export type VideoPreviewKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  title: 'Video',
  preview: 'Video preview: {name}',
  loading: 'Opening video…',
  failed: 'This video could not be played here. Its format may not be supported by this browser.',
  unsupported: 'Video preview requires the complete file contents.',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  title: 'Video',
  preview: 'Vista previa del video: {name}',
  loading: 'Abriendo el video…',
  failed: 'No se pudo reproducir este video aquí. Puede que este navegador no admita su formato.',
  unsupported: 'La vista previa de videos requiere el contenido completo del archivo.',
}

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Video preview selection, accessible name, and status text. */
    sidebarVideo: VideoPreviewKey
  }
}
