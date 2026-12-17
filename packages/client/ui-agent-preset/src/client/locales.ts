/** Locale bundles for the agent-preset hero chip, header label, and management section. */

/** Locale keys these surfaces render. */
export type AgentPresetSettingsKey =
  | 'error' | 'userTrust'
  | 'nav' | 'sectionIntro' | 'builtIn' | 'setDefault' | 'view'
  | 'presetAgentName' | 'presetAgentDescription'
  | 'presetAskName' | 'presetAskDescription'
  | 'presetPlanName' | 'presetPlanDescription'
  | 'presetCreatorName' | 'presetCreatorDescription'
  | 'duplicate' | 'duplicateUnavailable' | 'delete' | 'presetId' | 'presetIdPlaceholder' | 'copyOf'
  | 'displayName' | 'displayNamePlaceholder'
  | 'inUse' | 'selectionOffDefault' | 'noDescription' | 'builtInGroup' | 'customGroup'
  | 'brokenBadge' | 'brokenNoCopy' | 'switchRefused'
  | 'composition' | 'cancel' | 'close' | 'retry'
  | 'copyTitle' | 'copyIntro' | 'create' | 'creating' | 'creatorDraft'
  | 'openLocation' | 'showLocation' | 'revealedPathLabel'
  | 'idRequired' | 'idInvalid' | 'idTaken'
  | 'deleteTitle' | 'deleteDescription' | 'deleteConfirm' | 'deleting'
  | 'showPicker' | 'showPickerBeta' | 'showPickerDescription'
  | 'enablePickerToSetDefault' | 'enablePickerToCreate'
  | 'modeSwitchFailed' | 'modeAria'
  | 'customizeMenu' | 'customizeTitle' | 'customizeIntro' | 'customizeClose'
  | 'customizeCancel' | 'customizeSave' | 'customizePlaceholder' | 'customizeFailed'
  | 'agentWarnAcknowledge' | 'agentWarnCancel' | 'agentWarnConfirm'
  | 'implementPlan'
  | 'accessFull' | 'accessSemi' | 'accessSandbox' | 'accessAria'
  | 'accessFullHint' | 'accessSemiHint' | 'accessSandboxHint' | 'accessFailed'
  | 'fullWarnTitle' | 'fullWarnDescription' | 'fullWarnConfirm'
  | 'limitsMenu' | 'limitsNone' | 'limitsMinutesShort' | 'limitsStepsShort' | 'limitsUsdShort'
  | 'limitsTitle' | 'limitsClose' | 'limitsDescription'
  | 'limitsMinutes' | 'limitsSteps' | 'limitsUsd' | 'limitsWarnAt'
  | 'limitsApply' | 'limitsClear' | 'limitsCancel'
  | 'limitsErrorMinutes' | 'limitsErrorSteps' | 'limitsErrorUsd' | 'limitsErrorWarnAt' | 'limitsErrorEmpty'

/** English copy. */
export const en: Record<AgentPresetSettingsKey, string> = {
  error: 'Could not load agent presets.',
  userTrust: 'Custom',
  nav: 'Agent presets',
  sectionIntro:
    'Choose Manual, Plan, Agent, or Creator for each new task. You can also create custom modes from any of these presets.',
  builtIn: 'Built-in',
  setDefault: 'Set as default',
  view: 'View',
  presetAgentName: 'Agent',
  presetAgentDescription:
    'Autonomous lead agent: explores, edits, runs commands, uses skills and MCP servers, and delegates to subagents. Reach is set by the access selector.',
  presetAskName: 'Manual',
  presetAskDescription:
    'Step-by-step agent that works alongside you and asks permission before edits or commands.',
  presetPlanName: 'Plan',
  presetPlanDescription:
    'Explores the project and produces a decision-complete plan before any change is made.',
  presetCreatorName: 'Creator',
  presetCreatorDescription:
    'Full access to the machine for creating Cordis plugins and modifying TraceAgent itself.',
  duplicate: 'Duplicate',
  duplicateUnavailable: 'This deployment has no writable preset directory',
  delete: 'Delete',
  presetId: 'Identifier',
  presetIdPlaceholder: 'my-agent',
  displayName: 'Name',
  displayNamePlaceholder: 'Shown in the picker; defaults to the identifier',
  inUse: 'New task default',
  selectionOffDefault: 'Default',
  builtInGroup: 'Built-in',
  customGroup: 'Custom',
  noDescription: 'No description.',
  brokenBadge: 'Failed to load',
  brokenNoCopy: 'A preset that failed to load cannot be duplicated',
  switchRefused: 'Could not switch to {name}: {reason}',
  copyOf: 'Copied from',
  composition: 'Composition (agent.cordis.yml)',
  cancel: 'Cancel',
  close: 'Close',
  retry: 'Retry',
  copyTitle: 'Duplicate preset',
  copyIntro:
    'The whole preset is copied on this machine. The identifier becomes its directory name and cannot '
    + 'be changed later; everything else is edited in the preset\'s own files.',
  create: 'Create',
  creating: 'Creating…',
  creatorDraft: 'Create a custom mode with Agent',
  openLocation: 'Open folder',
  showLocation: 'Show location',
  revealedPathLabel: 'Preset files:',
  idRequired: 'Give the preset an identifier.',
  idInvalid: 'Use lowercase letters, digits, and hyphens, starting with a letter or digit.',
  idTaken: 'A preset with this identifier already exists.',
  deleteTitle: 'Delete this preset?',
  deleteDescription:
    'The preset directory is deleted. Sessions already running on it keep working; new sessions cannot select it.',
  deleteConfirm: 'Delete',
  deleting: 'Deleting…',
  showPicker: 'Allow switching Agent modes',
  showPickerBeta: 'Beta',
  showPickerDescription:
    'Choose Manual, Plan, Agent, or Creator for a new task. Existing conversations keep the mode they started with.',
  enablePickerToSetDefault: 'Turn on Agent mode selection to choose a default',
  enablePickerToCreate: 'Turn on Agent mode selection to start Creator mode',
  modeSwitchFailed: 'Could not switch mode.',
  modeAria: 'Mode: {name}',
  customizeMenu: 'Customize instructions…',
  customizeTitle: 'Customize mode instructions',
  customizeIntro: 'Extra instructions added to the system prompt each time the session runs in that mode.',
  customizeClose: 'Close',
  customizeCancel: 'Cancel',
  customizeSave: 'Save',
  customizePlaceholder: 'Instructions for this mode (leave empty to use the default)',
  customizeFailed: 'Could not save the instructions.',
  agentWarnAcknowledge: 'I understand the risks',
  agentWarnCancel: 'Cancel',
  agentWarnConfirm: 'Switch mode',
  implementPlan: 'Implement',
  accessFull: 'Full Access',
  accessSemi: 'Semi Access',
  accessSandbox: 'Sandbox',
  accessAria: 'Access for {name}',
  accessFullHint: 'Runs everything without asking, except the commands you set to confirm first.',
  accessSemiHint: 'Asks before risky commands and the ones you set to confirm first.',
  accessSandboxHint: 'Writes only inside the workspace and asks before going further.',
  accessFailed: 'Could not change the access level.',
  fullWarnTitle: 'Give {name} full access?',
  fullWarnDescription: 'This mode will run commands and change files anywhere on this computer without asking, except the commands you set to confirm first.',
  fullWarnConfirm: 'Use Full Access',
  limitsMenu: 'Turn limit',
  limitsNone: 'Off',
  limitsMinutesShort: '{n}m',
  limitsStepsShort: '{n} steps',
  limitsUsdShort: '${n}',
  limitsTitle: 'Per-turn limits',
  limitsClose: 'Close limits dialog',
  limitsDescription: 'Cap wall-clock minutes, steps, and USD spend per turn. Leave any field empty to disable that limit.',
  limitsMinutes: 'Minutes',
  limitsSteps: 'Steps',
  limitsUsd: 'Max USD',
  limitsWarnAt: 'Warn at (%)',
  limitsApply: 'Apply limits',
  limitsClear: 'Clear limits',
  limitsCancel: 'Cancel',
  limitsErrorMinutes: 'Minutes must be greater than 0',
  limitsErrorSteps: 'Steps must be a positive integer',
  limitsErrorUsd: 'Max USD must be greater than 0',
  limitsErrorWarnAt: 'Warning threshold must be between 50% and 95%',
  limitsErrorEmpty: 'Set at least one limit (minutes, steps, or USD)',
}

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<AgentPresetSettingsKey, string> = {
  error: 'No se pudieron cargar los preajustes de agente.',
  userTrust: 'Personalizado',
  nav: 'Preajustes de agente',
  sectionIntro: 'Elige Manual, Plan, Agent o Creator para cada tarea nueva. También puedes crear modos personalizados a partir de cualquiera de estos preajustes.',
  builtIn: 'Integrado',
  setDefault: 'Establecer como predeterminado',
  view: 'Ver',
  presetAgentName: 'Agent',
  presetAgentDescription: 'Agente principal autónomo: explora, edita, ejecuta comandos, usa habilidades y servidores MCP, y delega en subagentes. El alcance lo define el selector de acceso.',
  presetAskName: 'Manual',
  presetAskDescription: 'Agente paso a paso que trabaja junto a ti y pide permiso antes de editar archivos o ejecutar comandos.',
  presetPlanName: 'Plan',
  presetPlanDescription: 'Explora el proyecto y produce un plan completo para decidir antes de hacer cualquier cambio.',
  presetCreatorName: 'Creator',
  presetCreatorDescription: 'Acceso completo a la máquina para crear plugins de Cordis y modificar el propio TraceAgent.',
  duplicate: 'Duplicar',
  duplicateUnavailable: 'Esta instalación no tiene un directorio de preajustes editable',
  delete: 'Eliminar',
  presetId: 'Identificador',
  presetIdPlaceholder: 'mi-agente',
  displayName: 'Nombre',
  displayNamePlaceholder: 'Se muestra en el selector; por defecto, el identificador',
  inUse: 'Predeterminado para tareas nuevas',
  selectionOffDefault: 'Predeterminado',
  builtInGroup: 'Integrados',
  customGroup: 'Personalizados',
  noDescription: 'Sin descripción.',
  brokenBadge: 'Error al cargar',
  brokenNoCopy: 'Un preajuste que no se pudo cargar no se puede duplicar',
  switchRefused: 'No se pudo cambiar a {name}: {reason}',
  copyOf: 'Copiado de',
  composition: 'Composición (agent.cordis.yml)',
  cancel: 'Cancelar',
  close: 'Cerrar',
  retry: 'Reintentar',
  copyTitle: 'Duplicar preajuste',
  copyIntro: 'Todo el preajuste se copia en este equipo. El identificador se convierte en el nombre de su directorio y no se puede cambiar después; lo demás se edita en los archivos propios del preajuste.',
  create: 'Crear',
  creating: 'Creando…',
  creatorDraft: 'Crear un modo personalizado con Agent',
  openLocation: 'Abrir carpeta',
  showLocation: 'Mostrar ubicación',
  revealedPathLabel: 'Archivos del preajuste:',
  idRequired: 'Asigna un identificador al preajuste.',
  idInvalid: 'Usa letras minúsculas, dígitos y guiones, empezando por una letra o un dígito.',
  idTaken: 'Ya existe un preajuste con este identificador.',
  deleteTitle: '¿Eliminar este preajuste?',
  deleteDescription: 'Se elimina el directorio del preajuste. Las sesiones que ya lo usan siguen funcionando; las sesiones nuevas no podrán seleccionarlo.',
  deleteConfirm: 'Eliminar',
  deleting: 'Eliminando…',
  showPicker: 'Permitir cambiar el modo de Agent',
  showPickerBeta: 'Beta',
  showPickerDescription: 'Elige Manual, Plan, Agent o Creator para una tarea nueva. Las conversaciones existentes conservan el modo con el que empezaron.',
  enablePickerToSetDefault: 'Activa la selección de modo de Agent para elegir un predeterminado',
  enablePickerToCreate: 'Activa la selección de modo de Agent para iniciar el modo Creator',
  modeSwitchFailed: 'No se pudo cambiar de modo.',
  modeAria: 'Modo: {name}',
  customizeMenu: 'Personalizar instrucciones…',
  customizeTitle: 'Personalizar las instrucciones del modo',
  customizeIntro: 'Instrucciones adicionales que se añaden al prompt del sistema cada vez que la sesión se ejecuta en ese modo.',
  customizeClose: 'Cerrar',
  customizeCancel: 'Cancelar',
  customizeSave: 'Guardar',
  customizePlaceholder: 'Instrucciones para este modo (déjalo vacío para usar las predeterminadas)',
  customizeFailed: 'No se pudieron guardar las instrucciones.',
  agentWarnAcknowledge: 'Entiendo los riesgos',
  agentWarnCancel: 'Cancelar',
  agentWarnConfirm: 'Cambiar de modo',
  implementPlan: 'Implementar',
  accessFull: 'Full Access',
  accessSemi: 'Semi Access',
  accessSandbox: 'Sandbox',
  accessAria: 'Acceso de {name}',
  accessFullHint: 'Ejecuta todo sin preguntar, salvo los comandos que configuraste para confirmar antes.',
  accessSemiHint: 'Pregunta antes de comandos de riesgo y de los que configuraste para confirmar antes.',
  accessSandboxHint: 'Solo escribe dentro del espacio de trabajo y pregunta antes de ir más allá.',
  accessFailed: 'No se pudo cambiar el nivel de acceso.',
  fullWarnTitle: '¿Dar acceso completo a {name}?',
  fullWarnDescription: 'Este modo ejecutará comandos y modificará archivos en cualquier parte de este equipo sin preguntar, salvo los comandos que configuraste para confirmar antes.',
  fullWarnConfirm: 'Usar Full Access',
  limitsMenu: 'Límite de turno',
  limitsNone: 'Desactivado',
  limitsMinutesShort: '{n} min',
  limitsStepsShort: '{n} pasos',
  limitsUsdShort: '${n}',
  limitsTitle: 'Límites por turno',
  limitsClose: 'Cerrar diálogo de límites',
  limitsDescription: 'Limita los minutos, los pasos y el gasto en USD por turno. Deja un campo vacío para desactivar ese límite.',
  limitsMinutes: 'Minutos',
  limitsSteps: 'Pasos',
  limitsUsd: 'USD máx.',
  limitsWarnAt: 'Avisar al (%)',
  limitsApply: 'Aplicar límites',
  limitsClear: 'Quitar límites',
  limitsCancel: 'Cancelar',
  limitsErrorMinutes: 'Los minutos deben ser mayores que 0',
  limitsErrorSteps: 'Los pasos deben ser un entero positivo',
  limitsErrorUsd: 'El máximo en USD debe ser mayor que 0',
  limitsErrorWarnAt: 'El umbral de aviso debe estar entre 50 % y 95 %',
  limitsErrorEmpty: 'Indica al menos un límite (minutos, pasos o USD)',
}

// The resolution itself is the shared fold in `ta-agent-presets/display`,
// re-exported here so every surface in this plugin reads one path; the
// Settings plugin list inlines the same fold over this plugin's dictionaries.
export { presetDisplayText } from '@eddym06/traceagent-agent-presets/display'
export type { PresetDisplaySource, PresetDisplayText } from '@eddym06/traceagent-agent-presets/display'
