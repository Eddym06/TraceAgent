/**
 * English copy for the Memory settings section — this package registers with
 * the single-locale form (`ctx.locale.register(NS, 'en', en)`) rather than
 * the typed `{ zh, en }` form every other settings package uses, since the
 * typed form requires both built-in locales at once ("bilingual balance
 * enforced at registration") and no Chinese translation is authored here.
 * The locale registry's fallback chain serves this English text to every
 * active locale, including zh, rather than showing anything broken.
 */
export const en = {
  nav: 'Memory',
  title: 'Workspace memory',
  subtitle: 'Durable notes the model writes to itself, scoped to one workspace and shown to it automatically at the start of every future session there.',
  workspace: 'Workspace',
  noWorkspace: 'None',
  loadingWorkspaces: 'Reading workspaces…',
  noWorkspaces: 'No workspaces are registered yet.',
  loading: 'Reading memory…',
  error: 'Memory could not be read right now.',
  retry: 'Retry',
  refresh: 'Refresh',
  empty: 'No memory saved for this workspace yet.',
  add: 'Add memory',
  closeForm: 'Close form',
  fieldNewText: 'New memory',
  newPlaceholder: 'For example: prefers terse replies; chose Postgres here for the existing ops tooling…',
  adding: 'Adding…',
  fieldText: 'Memory text',
  updated: 'Updated {when}',
  save: 'Save',
  saving: 'Saving…',
  delete: 'Delete',
  deleteConfirm: 'Confirm delete',
  failed: 'Action failed: {reason}',
} satisfies Record<string, string>

/** Dictionary key union of the Memory settings section. */
export type MemoryLocaleKey = keyof typeof en

/** Spanish copy; keys left out fall back to English. */
export const es: Partial<Record<MemoryLocaleKey, string>> = {
  nav: 'Memoria',
  title: 'Memoria del espacio de trabajo',
  subtitle: 'Notas duraderas que el modelo escribe para sí mismo, limitadas a un espacio de trabajo y mostradas automáticamente al inicio de cada sesión futura allí.',
  workspace: 'Espacio de trabajo',
  noWorkspace: 'Ninguno',
  loadingWorkspaces: 'Leyendo espacios de trabajo…',
  noWorkspaces: 'Aún no hay espacios de trabajo registrados.',
  loading: 'Leyendo memoria…',
  error: 'No se pudo leer la memoria ahora.',
  retry: 'Reintentar',
  refresh: 'Actualizar',
  empty: 'Aún no hay memoria guardada para este espacio de trabajo.',
  add: 'Añadir memoria',
  closeForm: 'Cerrar formulario',
  fieldNewText: 'Nueva memoria',
  newPlaceholder: 'Por ejemplo: prefiere respuestas breves; se eligió Postgres aquí por las herramientas de operaciones existentes…',
  adding: 'Añadiendo…',
  fieldText: 'Texto de la memoria',
  updated: 'Actualizado {when}',
  save: 'Guardar',
  saving: 'Guardando…',
  delete: 'Eliminar',
  deleteConfirm: 'Confirmar eliminación',
  failed: 'Acción fallida: {reason}',
}
