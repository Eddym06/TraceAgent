/** Locale bundles for the agent-preset hero chip, header label, and management section. */

/** Locale keys these surfaces render. */
export type AgentPresetSettingsKey =
  | 'error' | 'userTrust' | 'seatHint' | 'headerHint'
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
  | 'agentWarnTitle' | 'agentWarnDescription' | 'agentWarnAcknowledge' | 'agentWarnCancel' | 'agentWarnConfirm'
  | 'implementPlan'

/** English copy. */
export const en: Record<AgentPresetSettingsKey, string> = {
  error: 'Could not load agent presets.',
  userTrust: 'Custom',
  seatHint: 'Agent preset for the session you are about to start',
  headerHint: 'The agent preset this session runs, fixed when it started',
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
  agentWarnTitle: 'Switch to {name}?',
  agentWarnDescription: 'This mode can run commands and change files without asking each time.',
  agentWarnAcknowledge: 'I understand the risks',
  agentWarnCancel: 'Cancel',
  agentWarnConfirm: 'Switch mode',
  implementPlan: 'Implement',
}

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<AgentPresetSettingsKey, string> = {
  error: 'No se pudieron cargar los preajustes de agente.',
  userTrust: 'Personalizado',
  seatHint: 'Preajuste de agente para la sesión que vas a iniciar',
  headerHint: 'El preajuste de agente que usa esta sesión, fijado al iniciarla',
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
  agentWarnTitle: '¿Cambiar a {name}?',
  agentWarnDescription: 'Este modo puede ejecutar comandos y modificar archivos sin pedirte confirmación cada vez.',
  agentWarnAcknowledge: 'Entiendo los riesgos',
  agentWarnCancel: 'Cancelar',
  agentWarnConfirm: 'Cambiar de modo',
  implementPlan: 'Implementar',
}

// The resolution itself is the shared fold in `dsh-agent-presets/display`,
// re-exported here so every surface in this plugin reads one path; the
// Settings plugin list inlines the same fold over this plugin's dictionaries.
export { presetDisplayText } from '@eddym06/traceagent-agent-presets/display'
export type { PresetDisplaySource, PresetDisplayText } from '@eddym06/traceagent-agent-presets/display'
