/** `settings.permission` namespace dictionaries (the Permission row's copy). */

/** English dictionary and key-set source of truth. */
export const en = {
  'title': 'Permission',
  'description': 'Choose the default permission mode for new sessions',
  'loading': 'Loading',
  'unavailable': 'Unavailable',
  'preset.readOnly': 'Read Only',
  'preset.workspaceWrite': 'Workspace Write',
  'preset.fullAccess': 'Full access',
  'confirm.title': 'Enable Full access?',
  'confirm.description': 'Full access lets new sessions reduce confirmation steps and perform more actions directly, including sensitive operations, file changes, or external commands. Only use it when you trust subsequent tasks.',
  'confirm.acknowledge': 'I understand the risks and want to continue',
  'confirm.cancel': 'Cancel',
  'confirm.enable': 'Enable Full access',
  'rules.title': 'Always ask before',
  'rules.description': 'Require confirmation even when running in autonomous Agent mode',
  'rules.gitPush': 'Running git push',
  'rules.deleteFiles': 'Deleting files',
  'rules.externalCommands': 'Running shell commands',
} satisfies Record<string, string>

/** The settings.permission namespace key union. */
export type PermissionSettingsKey = keyof typeof en

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<PermissionSettingsKey, string> = {
  'title': 'Permisos',
  'description': 'Elige el modo de permisos predeterminado para las sesiones nuevas',
  'loading': 'Cargando',
  'unavailable': 'No disponible',
  'preset.readOnly': 'Solo lectura',
  'preset.workspaceWrite': 'Escritura en el espacio de trabajo',
  'preset.fullAccess': 'Acceso completo',
  'confirm.title': '¿Activar el acceso completo?',
  'confirm.description': 'Con el acceso completo, las sesiones nuevas reducen los pasos de confirmación y realizan más acciones directamente, incluidas operaciones sensibles, cambios en archivos o comandos externos. Úsalo solo si confías en las tareas siguientes.',
  'confirm.acknowledge': 'Entiendo los riesgos y quiero continuar',
  'confirm.cancel': 'Cancelar',
  'confirm.enable': 'Activar el acceso completo',
  'rules.title': 'Preguntar siempre antes de',
  'rules.description': 'Pedir confirmación aunque estés trabajando en modo Agente autónomo',
  'rules.gitPush': 'Ejecutar git push',
  'rules.deleteFiles': 'Borrar archivos',
  'rules.externalCommands': 'Ejecutar comandos de terminal',
}

/** English dictionary for the current-session popup gate. */
export const accessEn = {
  'preset.readOnly': 'Read Only',
  'preset.workspaceWrite': 'Workspace Write',
  'preset.fullAccess': 'Full access',
  'confirm.title': 'Enable Full access?',
  'confirm.description': 'Full access reduces confirmation steps and lets the agent perform more actions directly, including sensitive operations, file changes, or external commands. Only use it when you trust the current task.',
  'confirm.acknowledge': 'I understand the risks and want to continue',
  'confirm.cancel': 'Cancel',
  'confirm.enable': 'Enable Full access',
  'rules.title': 'Always ask before',
  'rules.description': 'Require confirmation even when running in autonomous Agent mode',
  'rules.gitPush': 'Running git push',
  'rules.deleteFiles': 'Deleting files',
  'rules.externalCommands': 'Running shell commands',
} satisfies Record<string, string>

/** Current-session popup-gate key union. */
export type PermissionAccessKey = keyof typeof accessEn

/** Spanish dictionary for the current-session popup gate. */
export const accessEs: Record<PermissionAccessKey, string> = {
  'preset.readOnly': 'Solo lectura',
  'preset.workspaceWrite': 'Escritura en el espacio de trabajo',
  'preset.fullAccess': 'Acceso completo',
  'confirm.title': '¿Activar el acceso completo?',
  'confirm.description': 'El acceso completo reduce los pasos de confirmación y permite al agente realizar más acciones directamente, incluidas operaciones sensibles, cambios en archivos o comandos externos. Úsalo solo si confías en la tarea actual.',
  'confirm.acknowledge': 'Entiendo los riesgos y quiero continuar',
  'confirm.cancel': 'Cancelar',
  'confirm.enable': 'Activar el acceso completo',
  'rules.title': 'Preguntar siempre antes de',
  'rules.description': 'Pedir confirmación aunque estés trabajando en modo Agente autónomo',
  'rules.gitPush': 'Ejecutar git push',
  'rules.deleteFiles': 'Borrar archivos',
  'rules.externalCommands': 'Ejecutar comandos de terminal',
}
