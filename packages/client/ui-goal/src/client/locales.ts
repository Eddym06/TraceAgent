/** `goal` namespace dictionaries. */

/** The goal namespace key union. */
export type GoalKey = keyof typeof en

/** English dictionary (the key-set source of truth). */
export const en = {
  'phase.active': 'Ongoing Goal',
  'phase.active.disarmed': 'Inactive Goal',
  'phase.paused': 'Paused Goal',
  'phase.blocked': 'Blocked Goal',
  'objective.aria': 'Goal objective',
  'commandInput.aria': 'Command input',
  'action.save': 'Save goal',
  'action.cancel': 'Cancel edit',
  'action.pause': 'Pause goal',
  'action.resume': 'Resume goal',
  'action.edit': 'Edit goal',
  'action.clear': 'Clear goal',
  'tasks.toggle': 'Show or hide the task list',
  'tasks.list': 'Task list',
  'tasks.progress': '{done}/{total}',
  'tasks.status.pending': 'Pending',
  'tasks.status.in_progress': 'In progress',
  'tasks.status.completed': 'Completed',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'phase.active': 'Objetivo en curso',
  'phase.active.disarmed': 'Objetivo inactivo',
  'phase.paused': 'Objetivo en pausa',
  'phase.blocked': 'Objetivo bloqueado',
  'objective.aria': 'Objetivo',
  'commandInput.aria': 'Entrada de comandos',
  'action.save': 'Guardar objetivo',
  'action.cancel': 'Cancelar edición',
  'action.pause': 'Pausar objetivo',
  'action.resume': 'Reanudar objetivo',
  'action.edit': 'Editar objetivo',
  'action.clear': 'Borrar objetivo',
  'tasks.toggle': 'Mostrar u ocultar la lista de tareas',
  'tasks.list': 'Lista de tareas',
  'tasks.progress': '{done}/{total}',
  'tasks.status.pending': 'Pendiente',
  'tasks.status.in_progress': 'En curso',
  'tasks.status.completed': 'Completada',
}
