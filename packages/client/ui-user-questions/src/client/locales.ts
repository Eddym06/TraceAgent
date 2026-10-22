/** `question` namespace dictionaries. */

/** The question namespace key union. */
export type QuestionKey = keyof typeof en

/** English dictionary (the key-set source of truth). */
export const en = {
  'error.incomplete': 'Please complete this question first.',
  'error.unanswered': 'Please select an option or enter a custom answer.',
  'nav.prev': 'Previous question',
  'nav.next': 'Next question',
  'nav.minimize': 'Collapse the question card',
  'nav.maximize': 'Expand the question card',
  'nav.cancel': 'Dismiss all questions',
  'option.recommended': 'Recommended',
  'custom.placeholder': 'Type your answer',
  'action.skip': 'Skip this question',
  'action.next': 'Next',
  'plan.header': 'Plan review',
  'plan.approve': 'Approve',
  'plan.decline': 'Refuse',
  'plan.discuss': 'Chat about it',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'error.incomplete': 'Completa primero esta pregunta.',
  'error.unanswered': 'Selecciona una opción o escribe una respuesta personalizada.',
  'nav.prev': 'Pregunta anterior',
  'nav.next': 'Pregunta siguiente',
  'nav.minimize': 'Contraer la tarjeta de preguntas',
  'nav.maximize': 'Expandir la tarjeta de preguntas',
  'nav.cancel': 'Descartar todas las preguntas',
  'option.recommended': 'Recomendado',
  'custom.placeholder': 'Escribe tu respuesta',
  'action.skip': 'Omitir esta pregunta',
  'action.next': 'Siguiente',
  'plan.header': 'Revisión del plan',
  'plan.approve': 'Aprobar',
  'plan.decline': 'Rechazar',
  'plan.discuss': 'Hablar sobre ello',
}
