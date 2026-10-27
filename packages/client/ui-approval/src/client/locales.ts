/** `approval` namespace dictionaries. */

/** Approval dictionary key union. */
export type ApprovalKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  waiting: 'Waiting for approval',
  'detail.aria': 'Approval details',
  escalation: 'Tool {toolName} requests privileged execution',
  consequence: 'Rejecting denies this request; the tool will not run with elevated access.',
  reject: 'Reject',
  allowOnce: 'Allow once',
  'outcome.rejected.title': 'Approval rejected',
  'outcome.rejected.detail': '{toolName} did not run with elevated access.',
  'outcome.cancelled.title': 'Approval cancelled',
  'outcome.cancelled.detail': '{toolName} did not run; the request was withdrawn before a decision.',
  'outcome.unavailable.title': 'Approval unavailable',
  'outcome.unavailable.detail': 'No one answered the request, so {toolName} did not run.',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  waiting: 'Esperando aprobación',
  'detail.aria': 'Detalles de la aprobación',
  escalation: 'La herramienta {toolName} solicita ejecución con privilegios',
  consequence: 'Rechazar deniega esta solicitud; la herramienta no se ejecutará con acceso elevado.',
  reject: 'Rechazar',
  allowOnce: 'Permitir una vez',
  'outcome.rejected.title': 'Aprobación rechazada',
  'outcome.rejected.detail': '{toolName} no se ejecutó con acceso elevado.',
  'outcome.cancelled.title': 'Aprobación cancelada',
  'outcome.cancelled.detail': '{toolName} no se ejecutó; la solicitud se retiró antes de una decisión.',
  'outcome.unavailable.title': 'Aprobación no disponible',
  'outcome.unavailable.detail': 'Nadie respondió a la solicitud, así que {toolName} no se ejecutó.',
}
