/**
 * `sidebarTerminal` namespace dictionaries, and the namespace's declaration.
 *
 * The namespace merge lives with its key set so that any module naming
 * `PropsLocale<'sidebarTerminal'>` needs only this file.
 */
import type {} from '@eddym06/traceagent-client-ui-slots'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Terminal and task-output tab names, guide entries, and states. */
    sidebarTerminal: SidebarTerminalKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'sidebarTerminal'

/** The sidebarTerminal namespace key union. */
export type SidebarTerminalKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  'type.label': 'Terminal',
  'guide.title': 'Terminal',
  'guide.description': 'Your own shell in this workspace, with full access',
  'terminal.connecting': 'Opening the terminal…',
  'terminal.failed': 'The terminal could not be opened: {message}',
  'terminal.retry': 'Try again',
  'terminal.exited': 'The shell ended (exit code {code}).',
  'terminal.exitedSignal': 'The shell ended.',
  'terminal.aria': 'Terminal',
  'terminal.clear': 'Clear',
  'terminal.noWorkspace': 'This session has no workspace directory.',
  'job.type.label': 'Task output',
  'job.guide.title': 'Task output',
  'job.guide.description': 'Watch what a background task prints',
  'job.none': 'Pick a task from the Overview menu to see what it prints.',
  'job.unavailable': 'This task is no longer available: {message}',
  'job.loading': 'Reading the task…',
  'job.noOutput': 'Nothing printed yet.',
  'job.omitted': 'Earlier output was dropped ({count} characters).',
  'job.stop': 'Stop',
  'job.stopping': 'Stopping…',
  'job.follow': 'Follow',
  'job.copy': 'Copy',
  'job.copied': 'Copied',
  'job.status.running': 'running',
  'job.status.stopping': 'stopping',
  'job.status.completed': 'completed',
  'job.status.killed': 'cancelled',
  'job.status.failed': 'failed',
  'job.stopFailed': 'The task could not be stopped: {message}',
  'dynamics.title': 'terminal-dynamics',
  'dynamics.background': 'Background',
  'dynamics.backgrounded': 'Running in background',
  'dynamics.restore': 'Show',
  'dynamics.stop': 'Stop',
  'dynamics.close': 'Close',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'type.label': 'Terminal',
  'guide.title': 'Terminal',
  'guide.description': 'Tu propia consola en este espacio de trabajo, con acceso completo',
  'terminal.connecting': 'Abriendo la terminal…',
  'terminal.failed': 'No se pudo abrir la terminal: {message}',
  'terminal.retry': 'Reintentar',
  'terminal.exited': 'La consola terminó (código de salida {code}).',
  'terminal.exitedSignal': 'La consola terminó.',
  'terminal.aria': 'Terminal',
  'terminal.clear': 'Limpiar',
  'terminal.noWorkspace': 'Esta sesión no tiene directorio de trabajo.',
  'job.type.label': 'Salida de tarea',
  'job.guide.title': 'Salida de tarea',
  'job.guide.description': 'Mira lo que imprime una tarea en segundo plano',
  'job.none': 'Elige una tarea en el menú Resumen para ver lo que imprime.',
  'job.unavailable': 'Esta tarea ya no está disponible: {message}',
  'job.loading': 'Leyendo la tarea…',
  'job.noOutput': 'Todavía no ha impreso nada.',
  'job.omitted': 'Se descartó salida anterior ({count} caracteres).',
  'job.stop': 'Detener',
  'job.stopping': 'Deteniendo…',
  'job.follow': 'Seguir',
  'job.copy': 'Copiar',
  'job.copied': 'Copiado',
  'job.status.running': 'en ejecución',
  'job.status.stopping': 'deteniéndose',
  'job.status.completed': 'completada',
  'job.status.killed': 'cancelada',
  'job.status.failed': 'fallida',
  'job.stopFailed': 'No se pudo detener la tarea: {message}',
  'dynamics.title': 'terminal-dynamics',
  'dynamics.background': 'Background',
  'dynamics.backgrounded': 'En segundo plano',
  'dynamics.restore': 'Mostrar',
  'dynamics.stop': 'Parar',
  'dynamics.close': 'Cerrar',
}
