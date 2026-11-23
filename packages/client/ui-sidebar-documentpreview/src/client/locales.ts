/**
 * `sidebarDocumentPreview` namespace dictionaries.
 *
 * The failure lines are the point of this file: a preview that cannot show a
 * page has to say which of several different things went wrong, and each one
 * suggests a different next step for the reader.
 */

/** Text-preview dictionary key union. */
export type SidebarDocumentPreviewKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  loading: 'Reading…',
  loadMore: 'Load more',
  changed: 'The file has changed, showing the previous content.',
  reloadNow: 'Reload',
  reload: 'Read the file again',
  'wrap.enable': 'Turn on line wrap',
  'wrap.disable': 'Turn off line wrap',
  'wrap.aria': 'Line wrap',
  openWith: 'Open with',
  'diff.show': 'Show changes (+{added} −{removed})',
  'diff.hide': 'Show full file',
  'diff.label': 'Diff',
  'diff.truncated': 'Diff truncated.',
  'viewer.text': 'Plain text',
  resourceUnavailable: 'The file resource service is unavailable.',
  rendererUnavailable: 'The {name} preview is unavailable.',
  'error.notFound': 'File not found. It may have been moved or deleted.',
  'error.tooLarge': 'This page exceeds the {limit} limit and cannot be read.',
  'error.notText': 'Not a text file, preview is unavailable for now.',
  'error.notRegularFile': 'Not a regular file, nothing to display.',
  'error.unavailable': 'Read failed: {message}',
  retry: 'Retry',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  loading: 'Leyendo…',
  loadMore: 'Cargar más',
  changed: 'El archivo ha cambiado; se muestra el contenido anterior.',
  reloadNow: 'Recargar',
  reload: 'Leer el archivo de nuevo',
  'wrap.enable': 'Activar el ajuste de línea',
  'wrap.disable': 'Desactivar el ajuste de línea',
  'wrap.aria': 'Ajuste de línea',
  openWith: 'Abrir con',
  'diff.show': 'Ver cambios (+{added} −{removed})',
  'diff.hide': 'Ver archivo completo',
  'diff.label': 'Diff',
  'diff.truncated': 'Diff truncado.',
  'viewer.text': 'Texto sin formato',
  resourceUnavailable: 'El servicio de recursos de archivos no está disponible.',
  rendererUnavailable: 'La vista previa de {name} no está disponible.',
  'error.notFound': 'Archivo no encontrado. Es posible que se haya movido o eliminado.',
  'error.tooLarge': 'Esta página supera el límite de {limit} y no se puede leer.',
  'error.notText': 'No es un archivo de texto; la vista previa no está disponible por ahora.',
  'error.notRegularFile': 'No es un archivo normal; no hay nada que mostrar.',
  'error.unavailable': 'Error de lectura: {message}',
  retry: 'Reintentar',
}
