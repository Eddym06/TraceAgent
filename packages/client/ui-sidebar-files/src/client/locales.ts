/**
 * `sidebarFiles` namespace dictionaries, and the namespace's declaration.
 *
 * The failure lines name what the tree could not list, one code each, because a
 * directory that is gone, one outside the workspace, and a path that is not a
 * directory each suggest a different next step.
 *
 * The namespace merge lives with its key set so that any module naming
 * `TranslateNS<'sidebarFiles'>` or `PropsLocale<'sidebarFiles'>` needs only this
 * file, whichever entry a program loads first.
 */
import type {} from '@eddym06/traceagent-client-ui-slots'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** File-tree type name, guide entry, row states, and failure lines. */
    sidebarFiles: SidebarFilesKey
  }
}

/** Files dictionary key union. */
export type SidebarFilesKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  'type.label': 'Files',
  'guide.title': 'Workspace files',
  'guide.description': 'Browse files in this session\'s workspace',
  loading: 'Reading…',
  empty: 'Empty directory',
  truncated: 'Too many entries, showing only some of them.',
  noWorkspace: 'This session has no workspace directory.',
  reload: 'Reload',
  'entry.other': 'Not a file or a directory, so it cannot be opened.',
  'error.notFound': 'That directory is gone. It may have been moved or deleted.',
  'error.outsideWorkspace': 'That directory is outside the workspace, so the sidebar will not read it.',
  'error.notDirectory': 'That is not a directory.',
  'error.unavailable': 'Read failed: {message}',
  'git.added': 'Added',
  'git.modified': 'Modified',
  'git.deleted': 'Deleted',
  'git.untracked': 'Untracked',
  'git.renamed': 'Renamed',
  'git.conflicted': 'Conflicted',
  'git.count.added': '{count} lines added',
  'git.count.removed': '{count} lines removed',
  'deleted.heading': 'Deleted',
  'deleted.list': 'Deleted files',
  'git.unavailable': 'This workspace is not a Git repository.',
  'git.title': 'Source Control',
  'git.guide.title': 'Source Control',
  'git.guide.description': 'Stage, commit, and sync this workspace\'s Git changes',
  'git.branch.detached': 'detached HEAD',
  'git.action.pull': 'Pull',
  'git.action.push': 'Push',
  'git.action.stage': 'Stage changes',
  'git.action.unstage': 'Unstage changes',
  'git.action.stageAll': 'Stage all changes',
  'git.action.unstageAll': 'Unstage all changes',
  'git.action.discard': 'Discard changes',
  'git.action.discardConfirm': 'Confirm discard',
  'git.action.discardCancel': 'Keep changes',
  'git.commit.placeholder': 'Message (Ctrl+Enter to commit)',
  'git.commit.button': 'Commit',
  'git.section.staged': 'Staged Changes',
  'git.section.changes': 'Changes',
  'git.changes.count': '{count} changed files',
  'git.changes.staged': '{count} staged',
  'git.changes.collapse': 'Collapse changes',
  'git.changes.expand': 'Show changes',
  'git.history.title': 'Commit graph',
  'git.history.empty': 'No commits yet. Stage your files and create the first commit.',
  'git.history.more': 'Load older commits',
  'git.history.close': 'Close commit details',
  'git.history.files': '{count} changed files in this commit',
  'git.clean': 'No changes.',
  'git.diff.binary': 'Binary file — no text diff.',
  'git.diff.empty': 'No changes to show.',
  'git.diff.failed': 'Could not load the diff.',
  'git.diff.showFor': 'Show diff for {path}',
  'git.diff.hideFor': 'Hide diff for {path}',
  'git.notice.committed': 'Committed {hash}',
  'git.notice.pushed': 'Pushed to upstream.',
  'git.notice.pulled': 'Pulled from upstream.',
  'git.notice.nothingToCommit': 'Nothing staged to commit.',
  'git.notice.failed': 'Git error: {message}',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'type.label': 'Archivos',
  'guide.title': 'Archivos del espacio de trabajo',
  'guide.description': 'Explora los archivos del espacio de trabajo de esta sesión',
  loading: 'Leyendo…',
  empty: 'Directorio vacío',
  truncated: 'Demasiadas entradas; se muestran solo algunas.',
  noWorkspace: 'Esta sesión no tiene un directorio de espacio de trabajo.',
  reload: 'Recargar',
  'entry.other': 'No es un archivo ni un directorio, así que no se puede abrir.',
  'error.notFound': 'Ese directorio ya no existe. Es posible que se haya movido o eliminado.',
  'error.outsideWorkspace': 'Ese directorio está fuera del espacio de trabajo, así que el panel lateral no lo leerá.',
  'error.notDirectory': 'Eso no es un directorio.',
  'error.unavailable': 'Error de lectura: {message}',
  'git.added': 'Añadido',
  'git.modified': 'Modificado',
  'git.deleted': 'Eliminado',
  'git.untracked': 'Sin seguimiento',
  'git.renamed': 'Renombrado',
  'git.conflicted': 'En conflicto',
  'git.count.added': '{count} líneas añadidas',
  'git.count.removed': '{count} líneas eliminadas',
  'deleted.heading': 'Eliminados',
  'deleted.list': 'Archivos eliminados',
  'git.unavailable': 'Este espacio de trabajo no es un repositorio Git.',
  'git.title': 'Control de versiones',
  'git.guide.title': 'Control de versiones',
  'git.guide.description': 'Prepara, confirma y sincroniza los cambios Git de este espacio de trabajo',
  'git.branch.detached': 'HEAD separado',
  'git.action.pull': 'Pull',
  'git.action.push': 'Push',
  'git.action.stage': 'Preparar cambios',
  'git.action.unstage': 'Quitar cambios preparados',
  'git.action.stageAll': 'Preparar todos los cambios',
  'git.action.unstageAll': 'Quitar todos los cambios preparados',
  'git.action.discard': 'Descartar cambios',
  'git.action.discardConfirm': 'Confirmar el descarte',
  'git.action.discardCancel': 'Conservar cambios',
  'git.commit.placeholder': 'Mensaje (Ctrl+Intro para confirmar)',
  'git.commit.button': 'Commit',
  'git.section.staged': 'Cambios preparados',
  'git.section.changes': 'Cambios',
  'git.changes.count': '{count} archivos modificados',
  'git.changes.staged': '{count} preparados',
  'git.changes.collapse': 'Contraer cambios',
  'git.changes.expand': 'Mostrar cambios',
  'git.history.title': 'Grafo de commits',
  'git.history.empty': 'Todavía no hay commits. Prepara tus archivos y crea el primer commit.',
  'git.history.more': 'Cargar commits anteriores',
  'git.history.close': 'Cerrar los detalles del commit',
  'git.history.files': '{count} archivos modificados en este commit',
  'git.clean': 'Sin cambios.',
  'git.diff.binary': 'Archivo binario: sin diferencias de texto.',
  'git.diff.empty': 'No hay cambios que mostrar.',
  'git.diff.failed': 'No se pudieron cargar las diferencias.',
  'git.diff.showFor': 'Mostrar diferencias de {path}',
  'git.diff.hideFor': 'Ocultar diferencias de {path}',
  'git.notice.committed': 'Commit {hash} creado',
  'git.notice.pushed': 'Enviado al remoto.',
  'git.notice.pulled': 'Traído desde el remoto.',
  'git.notice.nothingToCommit': 'No hay nada preparado para confirmar.',
  'git.notice.failed': 'Error de Git: {message}',
}
