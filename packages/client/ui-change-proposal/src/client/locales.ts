/**
 * `changeProposal` namespace dictionaries, and the namespace's declaration.
 *
 * The namespace merge lives with its key set so that any module naming
 * `PropsLocale<'changeProposal'>` needs only this file.
 */
import type {} from '@eddym06/traceagent-client-ui-slots'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Proposal view and its tool row. */
    changeProposal: ChangeProposalKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'changeProposal'

/** The changeProposal namespace key union. */
export type ChangeProposalKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  'type.label': 'Proposal',
  'empty': 'When the agent proposes a change to your app, you compare it here before it is made.',

  'row.title': 'Proposal',
  'row.open': 'See proposal',
  'row.failed': 'No proposal was made',

  'state.copying': 'Copying the project…',
  'state.starting': 'Starting your app twice…',
  'state.capturing': 'Taking the pictures…',
  'state.ready': 'Ready to compare',
  'state.applying': 'Applying…',
  'state.applied': 'Applied',
  'state.undone': 'Undone',
  'state.failed': 'Could not be shown',
  'state.discarded': 'Discarded',
  'state.stale': 'Out of date',
  'state.conflict': 'Could not be applied',

  'choose': 'Proposal',
  'side.label': 'Version shown',
  'side.before': 'Before',
  'side.after': 'After',
  'side.hint': 'Left and right arrows switch between Before and After',
  'screen.label': 'Screen size',
  'screen.desktop': 'Computer',
  'screen.mobile': 'Phone',
  'picture': '{side}: {page} on a {screen} screen',
  'picture.loading': 'Loading the picture…',
  'picture.failed': 'The pictures of this proposal are not kept any more.',
  'same': 'Nothing changes on this screen.',
  'realData': 'This preview used your real data.',

  'waiting.title': 'Preparing Before and After',
  'waiting.note': 'You can keep working. Your project does not change.',
  'step.copying': 'Copy the project',
  'step.starting': 'Start the current and the new version',
  'step.capturing': 'Take the pictures',
  'step.done': 'done',
  'step.active': 'in progress',
  'step.pending': 'pending',

  'apply': 'Apply',
  'applying': 'Applying…',
  'discard': 'Discard',
  'cancel': 'Cancel',
  'undo': 'Undo',
  'undoing': 'Undoing…',
  'adjust': 'Ask for a change',
  'adjust.label': 'What should be different?',
  'adjust.placeholder': 'For example: make the button bigger',
  'adjust.send': 'Send',
  'adjust.message': 'Adjust proposal {id} ("{title}"): {request}',
  'redo': 'Make it again',
  'redo.message': 'Proposal {id} ("{title}") is out of date. Make it again on the project as it is now.',
  'fix': 'Ask the agent to fix it',
  'fix.message': 'Proposal {id} ("{title}") could not be shown. Find out why, fix it, and show it to me again.',

  'done.applied': 'The change is in your project.',
  'done.undone': 'Your project is as it was before this change.',
  'done.discarded': 'You discarded this proposal. Your project did not change.',
  'stale.title': 'This proposal is from an earlier version',
  'stale.text': 'Your project changed after the pictures were taken, so nothing was applied. Changed: {files}',
  'undo.changed': 'Not undone, because these files changed later: {files}',
  'conflict.title': 'The change could not be written',
  'conflict.text': 'You can press Apply again.',
  'conflict.interrupted': 'TraceAgent closed while it was applying the change. Press Apply to finish.',
  'failed.copy': 'The project could not be copied',
  'failed.start': 'Your app did not start in the copy',
  'failed.start.after': 'With this change your app does not start',
  'failed.capture': 'The page could not be shown',
  'failed.interrupted': 'The preview stopped before it finished',
  'failed.write': 'The change could not be written',
  'failed.text': 'Your project did not change.',
  'error': 'That did not work: {reason}',

  'diff.show': 'See the exact changes',
  'diff.failed': 'The changes of this proposal are not kept any more.',
  'diff.copy': 'Copy',
  'diff.copied': 'Copied',
  'diff.collapse': 'Collapse',
  'diff.expand': 'Show {hidden} more lines',
  'diff.files': '{count} files',
  'diff.file': '1 file',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<ChangeProposalKey, string> = {
  'type.label': 'Propuesta',
  'empty': 'Cuando el agente te proponga un cambio en tu app, lo comparas aquí antes de hacerlo.',

  'row.title': 'Propuesta',
  'row.open': 'Ver propuesta',
  'row.failed': 'No se hizo ninguna propuesta',

  'state.copying': 'Copiando el proyecto…',
  'state.starting': 'Arrancando tu app dos veces…',
  'state.capturing': 'Haciendo las capturas…',
  'state.ready': 'Lista para comparar',
  'state.applying': 'Aplicando…',
  'state.applied': 'Aplicada',
  'state.undone': 'Deshecha',
  'state.failed': 'No se pudo mostrar',
  'state.discarded': 'Descartada',
  'state.stale': 'Caducada',
  'state.conflict': 'No se pudo aplicar',

  'choose': 'Propuesta',
  'side.label': 'Versión que se muestra',
  'side.before': 'Antes',
  'side.after': 'Después',
  'side.hint': 'Las flechas izquierda y derecha cambian entre Antes y Después',
  'screen.label': 'Tamaño de pantalla',
  'screen.desktop': 'Computadora',
  'screen.mobile': 'Teléfono',
  'picture': '{side}: {page} en pantalla de {screen}',
  'picture.loading': 'Cargando la captura…',
  'picture.failed': 'Las capturas de esta propuesta ya no se conservan.',
  'same': 'En esta pantalla no cambia nada.',
  'realData': 'Esta vista usó tus datos reales.',

  'waiting.title': 'Preparando Antes y Después',
  'waiting.note': 'Puedes seguir con otra cosa. Tu proyecto no cambia.',
  'step.copying': 'Copiar el proyecto',
  'step.starting': 'Arrancar la versión actual y la nueva',
  'step.capturing': 'Hacer las capturas',
  'step.done': 'hecho',
  'step.active': 'en curso',
  'step.pending': 'pendiente',

  'apply': 'Aplicar',
  'applying': 'Aplicando…',
  'discard': 'Descartar',
  'cancel': 'Cancelar',
  'undo': 'Deshacer',
  'undoing': 'Deshaciendo…',
  'adjust': 'Pedir ajuste',
  'adjust.label': '¿Qué quieres distinto?',
  'adjust.placeholder': 'Por ejemplo: el botón más grande',
  'adjust.send': 'Enviar',
  'adjust.message': 'Ajusta la propuesta {id} («{title}»): {request}',
  'redo': 'Hacerla de nuevo',
  'redo.message': 'La propuesta {id} («{title}») caducó. Hazla de nuevo sobre el proyecto como está ahora.',
  'fix': 'Pedir al agente que lo arregle',
  'fix.message': 'La propuesta {id} («{title}») no se pudo mostrar. Averigua por qué, arréglalo y enséñamela otra vez.',

  'done.applied': 'El cambio está en tu proyecto.',
  'done.undone': 'Tu proyecto está como antes de este cambio.',
  'done.discarded': 'Descartaste esta propuesta. Tu proyecto no cambió.',
  'stale.title': 'Esta propuesta es de una versión anterior',
  'stale.text': 'Tu proyecto cambió después de las capturas, así que no se aplicó nada. Cambió: {files}',
  'undo.changed': 'No se deshizo, porque estos archivos cambiaron después: {files}',
  'conflict.title': 'No se pudo escribir el cambio',
  'conflict.text': 'Puedes pulsar Aplicar otra vez.',
  'conflict.interrupted': 'TraceAgent se cerró mientras aplicaba el cambio. Pulsa Aplicar para terminar.',
  'failed.copy': 'No se pudo copiar el proyecto',
  'failed.start': 'Tu app no arrancó en la copia',
  'failed.start.after': 'Con este cambio tu app no arranca',
  'failed.capture': 'No se pudo mostrar la página',
  'failed.interrupted': 'La vista previa se detuvo antes de terminar',
  'failed.write': 'No se pudo escribir el cambio',
  'failed.text': 'Tu proyecto no cambió.',
  'error': 'No funcionó: {reason}',

  'diff.show': 'Ver los cambios exactos',
  'diff.failed': 'Los cambios de esta propuesta ya no se conservan.',
  'diff.copy': 'Copiar',
  'diff.copied': 'Copiado',
  'diff.collapse': 'Contraer',
  'diff.expand': 'Mostrar {hidden} líneas más',
  'diff.files': '{count} archivos',
  'diff.file': '1 archivo',
}
