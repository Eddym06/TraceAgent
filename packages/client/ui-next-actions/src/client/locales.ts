/** `nextActions` namespace dictionaries. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'nextActions'

/** English dictionary (same key set). */
export const en = {
  'card.eyebrow': 'Suggested next step',
  'status.sending': 'Sending…',
  'status.sent': 'Sent ·',
  'status.declined': 'Dismissed · nothing is sent',
  'status.finished': 'Reply in the chat to continue',
  'status.failed': 'Could not send: {reason}',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'card.eyebrow': 'Siguiente paso sugerido',
  'status.sending': 'Enviando…',
  'status.sent': 'Enviado ·',
  'status.declined': 'Descartada · no se envía nada',
  'status.finished': 'Responde en el chat para continuar',
  'status.failed': 'No se pudo enviar: {reason}',
}

/** Union of this namespace's dictionary keys. */
export type NextActionsKey = keyof typeof en
