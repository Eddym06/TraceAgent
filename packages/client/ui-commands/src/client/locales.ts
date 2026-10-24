/**
 * `command` namespace dictionaries: the composer menu's section headings,
 * the client face (title, description, claim token) of the built-in Host
 * commands whose catalog descriptors carry English text only, and the
 * popupSelect shell's copy.
 */

/** The command namespace key union. */
export type CommandKey = keyof typeof en

/** English dictionary (the key-set source of truth). */
export const en = {
  'section.add': 'Add',
  'section.commands': 'Commands',
  'label.goal': 'Goal',
  'label.plan': 'Plan',
  'label.feedback': 'Feedback',
  'label.compact': 'Compact',
  'label.permission': 'Permission',
  'label.sandbox': 'Sandbox',
  'label.export': 'Export',
  'description.goal': 'Set or view the goal for a long-running task',
  'description.plan': 'Enter or leave plan mode',
  'description.feedback': 'Record feedback about this session',
  'description.compact': 'Compact older conversation history',
  'description.permission': 'Switch the permission preset (sandbox mode + approval policy)',
  'description.sandbox': 'List or revoke outside-workspace read approvals for this session',
  'description.export': 'Download this Session log as a ZIP archive',
  'token.goal': 'goal',
  'token.plan': 'plan',
  'token.feedback': 'feedback',
  'token.compact': 'compact',
  'token.permission': 'permission',
  'token.sandbox': 'sandbox',
  'token.export': 'export',
  'search.placeholder': 'Search…',
  'search.aria': 'Filter options',
  'status.loading': 'Loading options…',
  'status.applying': 'Applying…',
  'status.empty': 'No options',
  'overlay.aria': '/{command} options',
  'listbox.aria': '/{command} matches',
  'notice.attachmentsUnsupported': '/{command} does not accept attachments; remove them first',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'section.add': 'Añadir',
  'section.commands': 'Comandos',
  'label.goal': 'Objetivo',
  'label.plan': 'Plan',
  'label.feedback': 'Comentarios',
  'label.compact': 'Compactar',
  'label.permission': 'Permisos',
  'label.sandbox': 'Sandbox',
  'label.export': 'Exportar',
  'description.goal': 'Define o consulta el objetivo de una tarea de larga duración',
  'description.plan': 'Entra o sal del modo plan',
  'description.feedback': 'Registra comentarios sobre esta sesión',
  'description.compact': 'Compacta el historial de conversación más antiguo',
  'description.permission': 'Cambia el preajuste de permisos (modo de sandbox + política de aprobación)',
  'description.sandbox': 'Lista o revoca las lecturas aprobadas fuera del espacio de trabajo en esta sesión',
  'description.export': 'Descarga el registro de esta sesión como archivo ZIP',
  'token.goal': 'goal',
  'token.plan': 'plan',
  'token.feedback': 'feedback',
  'token.compact': 'compact',
  'token.permission': 'permission',
  'token.sandbox': 'sandbox',
  'token.export': 'export',
  'search.placeholder': 'Buscar…',
  'search.aria': 'Filtrar opciones',
  'status.loading': 'Cargando opciones…',
  'status.applying': 'Aplicando…',
  'status.empty': 'No hay opciones',
  'overlay.aria': 'Opciones de /{command}',
  'listbox.aria': 'Coincidencias de /{command}',
  'notice.attachmentsUnsupported': '/{command} no admite adjuntos; quítalos primero',
}
