/** Locale dictionaries for the Memory settings section. */

/** English dictionary and key-set source of truth. */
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

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<MemoryLocaleKey, string> = {
  nav: 'Memoria',
  title: 'Memoria del espacio de trabajo',
  subtitle: 'Notas duraderas que el modelo se escribe a sí mismo, limitadas a un espacio de trabajo y mostradas automáticamente al inicio de cada sesión futura en él.',
  workspace: 'Espacio de trabajo',
  noWorkspace: 'Ninguno',
  loadingWorkspaces: 'Leyendo espacios de trabajo…',
  noWorkspaces: 'Todavía no hay espacios de trabajo registrados.',
  loading: 'Leyendo la memoria…',
  error: 'No se puede leer la memoria en este momento.',
  retry: 'Reintentar',
  refresh: 'Actualizar',
  empty: 'Todavía no hay memoria guardada para este espacio de trabajo.',
  add: 'Añadir memoria',
  closeForm: 'Cerrar formulario',
  fieldNewText: 'Nueva memoria',
  newPlaceholder: 'Por ejemplo: prefiere respuestas breves; elegí Postgres aquí por las herramientas de operaciones existentes…',
  adding: 'Añadiendo…',
  fieldText: 'Texto de la memoria',
  updated: 'Actualizada {when}',
  save: 'Guardar',
  saving: 'Guardando…',
  delete: 'Eliminar',
  deleteConfirm: 'Confirmar eliminación',
  failed: 'La acción falló: {reason}',
}
