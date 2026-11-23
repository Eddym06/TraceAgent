/** `job` namespace dictionaries. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'job'

/** English dictionary (the key-set source of truth). */
export const en = {
  'count.live.one': '{count} background job running',
  'count.live.other': '{count} background jobs running',
  'count.idle.one': '{count} background job',
  'count.idle.other': '{count} background jobs',
  'list.aria': 'Background jobs',
  'background.chip': 'Background',
  'background.title': 'Background',
  'background.hint': 'What keeps running on your PC while the agent works.',
  'background.none': 'Nothing is running in the background.',
  'background.stop': 'Stop',
  'background.subagent': 'Subagent',
  'background.done': 'Finished',
  'tasks.heading': 'Background Tasks',
  'tasks.none': 'No background tasks yet.',
  'status.running': 'running',
  'status.stopping': 'stopping',
  'status.completed': 'completed',
  'status.killed': 'cancelled',
  'status.failed': 'failed',
  'duration.seconds': '{seconds}s',
  'duration.minutes': '{minutes}m {seconds}s',
  'duration.hours': '{hours}h {minutes}m',
  'duration.title.live': 'Running for {duration}',
  'duration.title.done': 'Took {duration}',
  'notify.completed': 'Job finished: {label}',
  'notify.failed': 'Job failed: {label}',
  'notify.killed': 'Job cancelled: {label}',
  'notify.title': 'TraceAgent',
  'notify.turnDone': 'Finished: {title}',
  'notify.approvalNeeded': 'Approval needed ({toolName}): {title}',
  'notify.approvalTool': 'Approval needed: {toolName}',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'count.live.one': '{count} tarea en segundo plano en ejecución',
  'count.live.other': '{count} tareas en segundo plano en ejecución',
  'count.idle.one': '{count} tarea en segundo plano',
  'count.idle.other': '{count} tareas en segundo plano',
  'list.aria': 'Tareas en segundo plano',
  'background.chip': 'Background',
  'background.title': 'Background',
  'background.hint': 'Lo que sigue corriendo en tu PC mientras el agente trabaja.',
  'background.none': 'No hay nada corriendo en segundo plano.',
  'background.stop': 'Parar',
  'background.subagent': 'Subagente',
  'background.done': 'Terminado',
  'tasks.heading': 'Tareas en segundo plano',
  'tasks.none': 'Aún no hay tareas en segundo plano.',
  'status.running': 'en ejecución',
  'status.stopping': 'deteniéndose',
  'status.completed': 'completada',
  'status.killed': 'cancelada',
  'status.failed': 'fallida',
  'duration.seconds': '{seconds} s',
  'duration.minutes': '{minutes} min {seconds} s',
  'duration.hours': '{hours} h {minutes} min',
  'duration.title.live': 'En ejecución desde hace {duration}',
  'duration.title.done': 'Duró {duration}',
  'notify.completed': 'Tarea terminada: {label}',
  'notify.failed': 'La tarea falló: {label}',
  'notify.killed': 'Tarea cancelada: {label}',
  'notify.title': 'TraceAgent',
  'notify.turnDone': 'Finalizado: {title}',
  'notify.approvalNeeded': 'Aprobación necesaria ({toolName}): {title}',
  'notify.approvalTool': 'Aprobación necesaria: {toolName}',
}

/** Key domain of the `job` namespace (en is the source of truth). */
export type JobKey = keyof typeof en
