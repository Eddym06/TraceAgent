/** `approval` namespace dictionaries. */

/** Approval dictionary key union. */
export type ApprovalKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  waiting: 'Waiting for approval',
  'detail.aria': 'Approval details',
  escalation: 'Tool {toolName} requests privileged execution',
  reject: 'Reject',
  allowOnce: 'Allow once',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  waiting: 'Esperando aprobación',
  'detail.aria': 'Detalles de la aprobación',
  escalation: 'La herramienta {toolName} solicita ejecución con privilegios',
  reject: 'Rechazar',
  allowOnce: 'Permitir una vez',
}
