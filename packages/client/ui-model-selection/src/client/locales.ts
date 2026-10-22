/**
 * `model` namespace dictionaries.
 *
 * `trigger.selectAria` intentionally matches `trigger.fallback` but remains a
 * separate key: the visible fallback label and the accessible name of
 * an unset trigger are free to diverge per locale, and folding it into
 * `trigger.aria` would announce the degenerate "Select model, current Select
 * model".
 */

/** The model namespace key union. */
export type ModelKey = keyof typeof en

/** English dictionary (the key-set source of truth). */
export const en = {
  'command.label': 'Model',
  'command.description': 'Select the model for this conversation',
  'option.loadError': 'Catalog failed to load: {message}',
  'option.deepseekV4Flash.description': 'Fast, efficient, and economical; suited to focused, routine, or parallel tasks.',
  'option.deepseekV4Pro.description': 'Stronger agentic coding, knowledge, and difficult reasoning; suited to complex or quality-critical tasks at higher cost.',
  'trigger.fallback': 'Select model',
  'trigger.loading': 'Loading models…',
  'trigger.selectAria': 'Select model',
  'trigger.aria': 'Select model, current {model}',
  'trigger.ariaEffort': 'Select model, current {model}, reasoning effort {effort}',
  'menu.aria': 'Model and reasoning effort',
  'menu.model': 'Model',
  'menu.effort': 'Effort',
  'effort.providerDefault': 'Default',
  'status.loading': 'Refreshing model list…',
  'error.action': 'Model operation failed: {message}',
  'action.reload': 'Reload',
  'warning.groupLoad': '{name} failed to load: {message}',
  'empty.models': 'No models available.',
  'blocked.composer': 'This model is unavailable — select one to continue',
  'empty.efforts': 'This model provides no reasoning effort levels.',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'command.label': 'Modelo',
  'command.description': 'Selecciona el modelo para esta conversación',
  'option.loadError': 'No se pudo cargar el catálogo: {message}',
  'option.deepseekV4Flash.description': 'Rápido, eficiente y económico; indicado para tareas concretas, rutinarias o paralelas.',
  'option.deepseekV4Pro.description': 'Mejor programación agéntica, conocimiento y razonamiento difícil; indicado para tareas complejas o críticas en calidad, con un coste mayor.',
  'trigger.fallback': 'Seleccionar modelo',
  'trigger.loading': 'Cargando modelos…',
  'trigger.selectAria': 'Seleccionar modelo',
  'trigger.aria': 'Seleccionar modelo, actual {model}',
  'trigger.ariaEffort': 'Seleccionar modelo, actual {model}, esfuerzo de razonamiento {effort}',
  'menu.aria': 'Modelo y esfuerzo de razonamiento',
  'menu.model': 'Modelo',
  'menu.effort': 'Esfuerzo',
  'effort.providerDefault': 'Predeterminado',
  'status.loading': 'Actualizando la lista de modelos…',
  'error.action': 'La operación con el modelo falló: {message}',
  'action.reload': 'Recargar',
  'warning.groupLoad': 'No se pudo cargar {name}: {message}',
  'empty.models': 'No hay modelos disponibles.',
  'blocked.composer': 'Este modelo no está disponible; selecciona otro para continuar',
  'empty.efforts': 'Este modelo no ofrece niveles de esfuerzo de razonamiento.',
}
