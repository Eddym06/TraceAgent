/**
 * `model` namespace dictionaries.
 *
 * `trigger.selectAria` intentionally matches `trigger.fallback` but remains a
 * separate key: the visible fallback label and the accessible name of
 * an unset trigger are free to diverge per locale, and folding it into
 * `trigger.aria` would announce the degenerate "Select model, current Select
 * model".
 */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'command.label': '模型',
  'command.description': '选择本会话使用的模型',
  'option.loadError': '目录加载失败：{message}',
  'option.deepseekV4Flash.description': '快速、高效且经济；适合目标明确、常规或并行任务。',
  'option.deepseekV4Pro.description': '更强的自主编码、知识与复杂推理能力；适合复杂或质量优先的任务，但成本更高。',
  'trigger.fallback': '选择模型',
  'trigger.loading': '正在加载模型…',
  'trigger.selectAria': '选择模型',
  'trigger.aria': '选择模型，当前 {model}',
  'trigger.ariaEffort': '选择模型，当前 {model}，推理等级 {effort}',
  'menu.aria': '模型与推理等级',
  'menu.model': '模型',
  'menu.effort': '推理等级',
  'effort.providerDefault': 'Default',
  'status.loading': '正在刷新模型列表…',
  'error.action': '模型操作失败：{message}',
  'action.reload': '重新加载',
  'warning.groupLoad': '{name} 加载失败：{message}',
  'empty.models': '没有可用的模型。',
  'blocked.composer': '当前模型不可用，请先选择模型',
  'empty.efforts': '当前模型未提供推理等级。',
} satisfies Record<string, string>

/** The model namespace key union. */
export type ModelKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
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
} satisfies Record<ModelKey, string>

/** Spanish dictionary; keys left out fall back to English. */
export const es: Partial<Record<ModelKey, string>> = {
  'command.label': 'Modelo',
  'command.description': 'Elegir el modelo de esta conversación',
  'option.loadError': 'No se pudo cargar el catálogo: {message}',
  'option.deepseekV4Flash.description': 'Rápido, eficiente y económico; ideal para tareas puntuales, rutinarias o en paralelo.',
  'option.deepseekV4Pro.description': 'Mejor programación agéntica, conocimiento y razonamiento difícil; ideal para tareas complejas o de alta calidad, con mayor costo.',
  'trigger.fallback': 'Elegir modelo',
  'trigger.loading': 'Cargando modelos…',
  'trigger.selectAria': 'Elegir modelo',
  'trigger.aria': 'Elegir modelo, actual {model}',
  'trigger.ariaEffort': 'Elegir modelo, actual {model}, esfuerzo de razonamiento {effort}',
  'menu.aria': 'Modelo y esfuerzo de razonamiento',
  'menu.model': 'Modelo',
  'menu.effort': 'Esfuerzo',
  'effort.providerDefault': 'Predeterminado',
  'status.loading': 'Actualizando lista de modelos…',
  'error.action': 'Falló la operación del modelo: {message}',
  'action.reload': 'Recargar',
  'warning.groupLoad': 'No se pudo cargar {name}: {message}',
  'empty.models': 'No hay modelos disponibles.',
  'blocked.composer': 'Este modelo no está disponible; elige uno para continuar',
  'empty.efforts': 'Este modelo no ofrece niveles de esfuerzo de razonamiento.',
}
