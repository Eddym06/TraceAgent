/** HTML renderer dictionary keys. */
export type HtmlPreviewKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  title: 'HTML',
  frame: 'HTML document preview',
  loading: 'Preparing HTML preview…',
  failed: 'This HTML document could not be previewed.',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  title: 'HTML',
  frame: 'Vista previa del documento HTML',
  loading: 'Preparando la vista previa de HTML…',
  failed: 'No se pudo previsualizar este documento HTML.',
}

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** HTML preview selection and status text. */
    documentHtml: HtmlPreviewKey
  }
}

// Spanish dictionary; missing keys fall back to English.
export const es: Partial<Record<HtmlPreviewKey, string>> = {
  'title': 'HTML',
  'frame': 'Vista previa del documento HTML',
  'loading': 'Preparando vista previa HTML…',
  'failed': 'No se pudo previsualizar este documento HTML.',
}
