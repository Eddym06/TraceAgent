/** PDF translation keys shared by both dictionaries. */
export type PdfLocaleKey = keyof typeof en

/** English PDF-renderer dictionary. */
export const en = {
  title: 'PDF',
  pageImage: 'PDF page {page}',
  loading: 'Opening PDF…',
  rendering: 'Rendering page…',
  failed: 'Cannot display PDF: {message}',
  password: 'This PDF requires a password; password-protected previews are not supported.',
  workerFailed: 'The PDF rendering process could not continue. Please retry.',
  unsupported: 'PDF preview requires the complete file contents.',
  retry: 'Retry',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  title: 'PDF',
  pageImage: 'Página {page} del PDF',
  loading: 'Abriendo el PDF…',
  rendering: 'Renderizando la página…',
  failed: 'No se puede mostrar el PDF: {message}',
  password: 'Este PDF requiere contraseña; no se admiten vistas previas de archivos protegidos con contraseña.',
  workerFailed: 'El proceso de renderizado del PDF no pudo continuar. Inténtalo de nuevo.',
  unsupported: 'La vista previa de PDF requiere el contenido completo del archivo.',
  retry: 'Reintentar',
}

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** PDF page, loading, and failure messages. */
    sidebarPdf: PdfLocaleKey
  }
}

// Spanish dictionary; missing keys fall back to English.
export const es: Partial<Record<PdfLocaleKey, string>> = {
  'title': 'PDF',
  'pageImage': 'Página {page} del PDF',
  'loading': 'Abriendo PDF…',
  'rendering': 'Renderizando página…',
  'failed': 'No se puede mostrar el PDF: {message}',
  'password': 'Este PDF requiere contraseña; no se admiten vistas previas protegidas.',
  'workerFailed': 'El proceso de renderizado del PDF no pudo continuar. Reintenta.',
  'unsupported': 'La vista previa del PDF requiere el contenido completo del archivo.',
  'retry': 'Reintentar',
}
