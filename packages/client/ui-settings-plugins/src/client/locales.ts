/** Locale bundles for the plugin configuration section and its plugin cards. */

/** Locale keys these surfaces render. */
export type PluginsSettingsLocaleKey =
  | 'nav' | 'title' | 'intro' | 'tabs' | 'configurableTab' | 'empty'
  | 'overridden' | 'reset' | 'readOnly' | 'expand' | 'collapse'
  | 'save' | 'saving' | 'discard' | 'unsaved' | 'saveFailed' | 'invalidNumber'
  | 'bashTitle' | 'bashDescription' | 'bashTimeoutMs' | 'bashTimeoutMsHint'
  | 'bashMaxOutputBytes' | 'bashMaxOutputBytesHint'
  | 'agentLoopTitle' | 'agentLoopDescription' | 'agentLoopMaxParallel' | 'agentLoopMaxParallelHint'
  | 'todoReminderTitle' | 'todoReminderDescription' | 'todoReminderAfter' | 'todoReminderAfterHint'
  | 'todoReminderMax' | 'todoReminderMaxHint'
  | 'webSearchTitle' | 'webSearchDescription'
  | 'webSearchApiKey' | 'webSearchApiKeyHint' | 'webSearchApiKeySet' | 'webSearchApiKeyUnset'
  | 'webSearchBaseUrl' | 'webSearchBaseUrlHint' | 'webSearchMaxUses' | 'webSearchMaxUsesHint'
  | 'subagentModelSelectionTitle' | 'subagentModelSelectionDescription'
  | 'subagentModelSelectionToggle' | 'subagentModelSelectionChoose' | 'subagentModelSelectionAllowed'
  | 'subagentModelSelectionLoading' | 'subagentModelSelectionLoadFailed' | 'subagentModelSelectionRetry'
  | 'subagentModelSelectionPartial' | 'subagentModelSelectionUnavailable'
  | 'subagentModelSelectionUnavailableGroup' | 'subagentModelSelectionEmpty'
  | 'subagentModelSelectionRequired' | 'subagentModelSelectionConflict' | 'subagentModelSelectionOff'

/** English copy. */
export const en: Record<PluginsSettingsLocaleKey, string> = {
  nav: 'Plugins',
  title: 'Plugins',
  intro: 'Configure and inspect the plugins installed in this deployment.',
  tabs: 'Plugin views',
  configurableTab: 'Plugin configuration',
  empty: 'This deployment exposes no plugin settings.',
  overridden: 'Overridden',
  reset: 'Reset to default',
  readOnly: 'This deployment stores settings read-only.',
  expand: 'Show settings',
  collapse: 'Hide settings',
  save: 'Save',
  saving: 'Saving…',
  discard: 'Discard',
  unsaved: 'Unsaved',
  saveFailed: 'The deployment did not accept these values; they were left for you to correct.',
  invalidNumber: 'Enter a number, or leave blank to use the default.',
  bashTitle: 'Shell',
  bashDescription: 'Limits every command the agent runs.',
  bashTimeoutMs: 'Command timeout (ms)',
  bashTimeoutMsHint: 'How long one command may run before it is terminated.',
  bashMaxOutputBytes: 'Output cap per stream (bytes)',
  bashMaxOutputBytesHint: 'Output beyond this spills to a temporary file rather than being lost.',
  agentLoopTitle: 'Agent loop',
  agentLoopDescription: 'How the agent dispatches tool calls.',
  agentLoopMaxParallel: 'Parallel tool calls',
  agentLoopMaxParallelHint: 'Upper bound on parallel-safe calls running at once within one step.',
  todoReminderTitle: 'Plan reminder',
  todoReminderDescription: 'Nudges the agent to keep its task list current while it works.',
  todoReminderAfter: 'Calls before a reminder',
  todoReminderAfterHint: 'Tool calls without a task list update, while tasks remain unfinished, before the agent is reminded. 0 turns the reminder off.',
  todoReminderMax: 'Reminders in a row',
  todoReminderMaxHint: 'How many reminders the agent may ignore before it is left alone until it updates the list or you write again. 0 turns the reminder off.',
  webSearchTitle: 'Web search',
  webSearchDescription: 'The DeepSeek search provider.',
  webSearchApiKey: 'API key',
  webSearchApiKeyHint: 'Stored outside the settings file. Leave blank to keep the current key.',
  webSearchApiKeySet: 'A key is configured.',
  webSearchApiKeyUnset: 'No key is configured; search is unavailable until one is.',
  webSearchBaseUrl: 'Endpoint',
  webSearchBaseUrlHint: 'Leave blank to use the provider default.',
  webSearchMaxUses: 'Max searches per request',
  webSearchMaxUsesHint: 'How many times one request may search before it must answer.',
  subagentModelSelectionTitle: 'Subagent',
  subagentModelSelectionDescription: 'Control which models agents may choose for subagents.',
  subagentModelSelectionToggle: 'Allow agents to choose models for subagents',
  subagentModelSelectionChoose: 'When enabled, agents can choose a provider, model, and reasoning effort for each subagent from the authorized models below. Applies only to new sessions.',
  subagentModelSelectionAllowed: 'Models agents may choose',
  subagentModelSelectionLoading: 'Loading models…',
  subagentModelSelectionLoadFailed: 'Models could not be loaded.',
  subagentModelSelectionRetry: 'Retry',
  subagentModelSelectionPartial: 'Some model providers could not be loaded; saved choices remain removable.',
  subagentModelSelectionUnavailable: 'Currently unavailable',
  subagentModelSelectionUnavailableGroup: 'Saved but currently unavailable',
  subagentModelSelectionEmpty: 'No model provider currently advertises a model.',
  subagentModelSelectionRequired: 'Select at least one model before saving.',
  subagentModelSelectionConflict: 'Settings changed elsewhere. Discard your draft and try again.',
  subagentModelSelectionOff: 'Subagents use configured defaults or inherit the parent agent\'s model. Saved model choices are retained.',
}

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<PluginsSettingsLocaleKey, string> = {
  nav: 'Plugins',
  title: 'Plugins',
  intro: 'Configura e inspecciona los plugins instalados en esta instalación.',
  tabs: 'Vistas de plugins',
  configurableTab: 'Configuración de plugins',
  empty: 'Esta instalación no expone ajustes de plugins.',
  overridden: 'Sobrescrito',
  reset: 'Restaurar el valor predeterminado',
  readOnly: 'Esta instalación guarda los ajustes en modo de solo lectura.',
  expand: 'Mostrar ajustes',
  collapse: 'Ocultar ajustes',
  save: 'Guardar',
  saving: 'Guardando…',
  discard: 'Descartar',
  unsaved: 'Sin guardar',
  saveFailed: 'La instalación no aceptó estos valores; quedaron para que los corrijas.',
  invalidNumber: 'Introduce un número, o déjalo en blanco para usar el valor predeterminado.',
  bashTitle: 'Shell',
  bashDescription: 'Limita cada comando que ejecuta el agente.',
  bashTimeoutMs: 'Tiempo límite del comando (ms)',
  bashTimeoutMsHint: 'Cuánto puede durar un comando antes de terminarse.',
  bashMaxOutputBytes: 'Límite de salida por flujo (bytes)',
  bashMaxOutputBytesHint: 'La salida que supere este límite se guarda en un archivo temporal en lugar de perderse.',
  agentLoopTitle: 'Bucle del agente',
  agentLoopDescription: 'Cómo despacha el agente las llamadas a herramientas.',
  agentLoopMaxParallel: 'Llamadas a herramientas en paralelo',
  agentLoopMaxParallelHint: 'Límite superior de llamadas seguras para paralelizar que se ejecutan a la vez dentro de un paso.',
  todoReminderTitle: 'Aviso del plan',
  todoReminderDescription: 'Empuja al agente a mantener su lista de tareas al día mientras trabaja.',
  todoReminderAfter: 'Llamadas antes de un aviso',
  todoReminderAfterHint: 'Llamadas a herramientas sin actualizar la lista de tareas, mientras queden tareas sin terminar, antes de avisar al agente. 0 desactiva el aviso.',
  todoReminderMax: 'Avisos seguidos',
  todoReminderMaxHint: 'Cuántos avisos puede ignorar el agente antes de dejarlo en paz hasta que actualice la lista o tú escribas de nuevo. 0 desactiva el aviso.',
  webSearchTitle: 'Búsqueda web',
  webSearchDescription: 'El proveedor de búsqueda de DeepSeek.',
  webSearchApiKey: 'Clave de API',
  webSearchApiKeyHint: 'Se guarda fuera del archivo de ajustes. Déjala en blanco para conservar la clave actual.',
  webSearchApiKeySet: 'Hay una clave configurada.',
  webSearchApiKeyUnset: 'No hay ninguna clave configurada; la búsqueda no está disponible hasta que la haya.',
  webSearchBaseUrl: 'Endpoint',
  webSearchBaseUrlHint: 'Déjalo en blanco para usar el valor predeterminado del proveedor.',
  webSearchMaxUses: 'Máximo de búsquedas por solicitud',
  webSearchMaxUsesHint: 'Cuántas veces puede buscar una solicitud antes de tener que responder.',
  subagentModelSelectionTitle: 'Subagente',
  subagentModelSelectionDescription: 'Controla qué modelos pueden elegir los agentes para los subagentes.',
  subagentModelSelectionToggle: 'Permitir que los agentes elijan modelos para los subagentes',
  subagentModelSelectionChoose: 'Cuando está activado, los agentes pueden elegir un proveedor, un modelo y un nivel de razonamiento para cada subagente entre los modelos autorizados de abajo. Solo se aplica a las sesiones nuevas.',
  subagentModelSelectionAllowed: 'Modelos que pueden elegir los agentes',
  subagentModelSelectionLoading: 'Cargando modelos…',
  subagentModelSelectionLoadFailed: 'No se pudieron cargar los modelos.',
  subagentModelSelectionRetry: 'Reintentar',
  subagentModelSelectionPartial: 'Algunos proveedores de modelos no se pudieron cargar; las opciones guardadas se pueden seguir quitando.',
  subagentModelSelectionUnavailable: 'No disponible ahora',
  subagentModelSelectionUnavailableGroup: 'Guardado, pero no disponible ahora',
  subagentModelSelectionEmpty: 'Ningún proveedor de modelos anuncia actualmente un modelo.',
  subagentModelSelectionRequired: 'Selecciona al menos un modelo antes de guardar.',
  subagentModelSelectionConflict: 'Los ajustes cambiaron en otro sitio. Descarta tu borrador e inténtalo de nuevo.',
  subagentModelSelectionOff: 'Los subagentes usan los valores predeterminados configurados o heredan el modelo del agente padre. Las opciones de modelo guardadas se conservan.',
}
