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

/** English copy. */
export const en: Record<AgentPresetSettingsKey, string> = {
  error: 'Could not load agent presets.',
  userTrust: 'Custom',
  seatHint: 'Agent preset for the session you are about to start',
  headerHint: 'The agent preset this session runs, fixed when it started',
  nav: 'Agent presets',
  sectionIntro:
    'Choose Ask, Plan, Agent, or Creator for each new task. You can also create custom modes from any of these presets.',
  builtIn: 'Built-in',
  setDefault: 'Set as default',
  view: 'View',
  presetAgentName: 'Agent',
  presetAgentDescription:
    'Autonomous lead agent: explores, edits, runs commands, uses skills and MCP servers, and delegates to subagents. Reach is set by the access selector.',
  presetAskName: 'Ask',
  presetAskDescription:
    'Read-only answers and explanations. Investigates the code and the web without changing anything.',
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
    'When off, every new task uses the default mode instead of asking. Existing conversations keep the mode they started with.',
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
}

/** Simplified Chinese copy. */
export const zh: Record<AgentPresetSettingsKey, string> = {
  error: '无法加载 Agent 预设。',
  userTrust: '自定义',
  seatHint: '即将开始的这个会话所用的 Agent 预设',
  headerHint: '本会话运行的 Agent 预设，开始时即固定',
  nav: 'Agent 预设',
  sectionIntro: '新任务可选择 Ask、Plan 或 Agent。也可以基于这些模式创建自定义模式。',
  builtIn: '内置',
  setDefault: '设为默认',
  view: '查看',
  presetAgentName: 'Agent',
  presetAgentDescription:
    'Autonomous lead agent: explores, edits, runs commands, uses skills and MCP servers, and delegates to subagents. Reach is set by the access selector.',
  presetAskName: 'Ask',
  presetAskDescription:
    'Read-only answers and explanations. Investigates the code and the web without changing anything.',
  presetPlanName: 'Plan',
  presetPlanDescription:
    'Explores the project and produces a decision-complete plan before any change is made.',
  presetCreatorName: 'Creator',
  presetCreatorDescription:
    'Full access to the machine for creating Cordis plugins and modifying TraceAgent itself.',
  duplicate: '复制',
  duplicateUnavailable: '此部署未配置可写的预设目录',
  delete: '删除',
  presetId: '标识符',
  presetIdPlaceholder: 'my-agent',
  displayName: '名称',
  displayNamePlaceholder: '选择器中显示的名字，缺省用标识符',
  inUse: '新任务默认',
  selectionOffDefault: '默认',
  builtInGroup: '内置',
  customGroup: '自定义',
  noDescription: '暂无描述。',
  brokenBadge: '加载失败',
  brokenNoCopy: '预设加载失败，不能复制',
  switchRefused: '无法切换到「{name}」：{reason}',
  copyOf: '复制自',
  composition: '组装（agent.cordis.yml）',
  cancel: '取消',
  close: '关闭',
  retry: '重试',
  copyTitle: '复制预设',
  copyIntro: '整个预设会在本机复制一份。标识符将成为目录名，事后无法更改；其余内容之后直接在预设自己的文件里编辑。',
  create: '创建',
  creating: '正在创建…',
  creatorDraft: '用 Agent 创建自定义模式',
  openLocation: '打开目录',
  showLocation: '查看路径',
  revealedPathLabel: '预设文件：',
  idRequired: '请填写标识符。',
  idInvalid: '只能使用小写字母、数字与连字符，且以字母或数字开头。',
  idTaken: '该标识符已被占用。',
  deleteTitle: '删除该预设？',
  deleteDescription: '预设目录将被删除。已在其上运行的会话不受影响；新会话将无法再选择它。',
  deleteConfirm: '删除',
  deleting: '正在删除…',
  showPicker: '允许切换agent模式',
  showPickerBeta: 'beta',
  showPickerDescription: '开启后，新任务可选择 Ask、Plan、Agent、Creator 及自定义模式；关闭后统一使用默认模式（默认为 Agent，可自定义）。仅影响新任务。',
  enablePickerToSetDefault: '请先开启 Agent 模式选择，再设置默认模式',
  enablePickerToCreate: '请先开启 Agent 模式选择，再启动创造模式',
  modeSwitchFailed: '无法切换模式。',
  modeAria: '模式：{name}',
  customizeMenu: '自定义指令…',
  customizeTitle: '自定义模式指令',
  customizeIntro: '会话在该模式下运行时，会把这些额外指令加入系统提示词。',
  customizeClose: '关闭',
  customizeCancel: '取消',
  customizeSave: '保存',
  customizePlaceholder: '该模式的指令（留空则使用默认）',
  customizeFailed: '无法保存指令。',
  agentWarnTitle: '切换到 {name}？',
  agentWarnDescription: '该模式可以直接执行命令并修改文件，无需每次询问。',
  agentWarnAcknowledge: '我已了解风险',
  agentWarnCancel: '取消',
  agentWarnConfirm: '切换模式',
}

// The resolution itself is the shared fold in `dsh-agent-presets/display`,
// re-exported here so every surface in this plugin reads one path; the
// Settings plugin list inlines the same fold over this plugin's dictionaries.
export { presetDisplayText } from '@eddym06/traceagent-agent-presets/display'
export type { PresetDisplaySource, PresetDisplayText } from '@eddym06/traceagent-agent-presets/display'

/** Spanish copy for the mode selector and the presets it names (registered as `es`). */
export const es: Partial<Record<AgentPresetSettingsKey, string>> = {
  error: 'No se pudieron cargar los presets de agente.',
  userTrust: 'Personalizado',
  seatHint: 'Preset de agente para la sesión que vas a iniciar',
  headerHint: 'El preset de agente que ejecuta esta sesión, fijado al iniciarla',
  nav: 'Presets de agente',
  sectionIntro: 'Elige Ask, Plan, Agent o Creator para cada tarea nueva. También puedes crear modos personalizados a partir de cualquiera de estos presets.',
  builtIn: 'Integrado',
  setDefault: 'Establecer como predeterminado',
  view: 'Ver',
  duplicate: 'Duplicar',
  duplicateUnavailable: 'Esta instalación no tiene un directorio de presets con permiso de escritura',
  delete: 'Eliminar',
  presetId: 'Identificador',
  presetIdPlaceholder: 'mi-agente',
  copyOf: 'Copiado de',
  displayName: 'Nombre',
  displayNamePlaceholder: 'Se muestra en el selector; por defecto, el identificador',
  inUse: 'Predeterminado para tareas nuevas',
  selectionOffDefault: 'Predeterminado',
  noDescription: 'Sin descripción.',
  builtInGroup: 'Integrados',
  customGroup: 'Personalizados',
  brokenBadge: 'Error al cargar',
  brokenNoCopy: 'Un preset que no se pudo cargar no se puede duplicar',
  switchRefused: 'No se pudo cambiar a {name}: {reason}',
  composition: 'Composición (agent.cordis.yml)',
  cancel: 'Cancelar',
  close: 'Cerrar',
  retry: 'Reintentar',
  copyTitle: 'Duplicar preset',
  copyIntro: 'Todo el preset se copia en este equipo. El identificador será el nombre de su directorio y no se podrá cambiar después; el resto se edita en los archivos del propio preset.',
  create: 'Crear',
  creating: 'Creando…',
  creatorDraft: 'Crear un modo personalizado con Agent',
  openLocation: 'Abrir carpeta',
  showLocation: 'Mostrar ubicación',
  revealedPathLabel: 'Archivos del preset:',
  idRequired: 'Indica un identificador para el preset.',
  idInvalid: 'Usa minúsculas, dígitos y guiones, empezando por una letra o un dígito.',
  idTaken: 'Ya existe un preset con este identificador.',
  deleteTitle: '¿Eliminar este preset?',
  deleteDescription: 'Se elimina el directorio del preset. Las sesiones que ya lo usan siguen funcionando; las nuevas no podrán seleccionarlo.',
  deleteConfirm: 'Eliminar',
  deleting: 'Eliminando…',
  showPicker: 'Permitir cambiar los modos de Agent',
  showPickerBeta: 'Beta',
  showPickerDescription: 'Si está desactivado, cada tarea nueva usa el modo predeterminado sin preguntar. Las conversaciones existentes conservan el modo con el que empezaron.',
  enablePickerToSetDefault: 'Activa la selección de modo de Agent para elegir un predeterminado',
  enablePickerToCreate: 'Activa la selección de modo de Agent para iniciar el modo Creator',
  modeAria: 'Modo, actual: {name}',
  modeSwitchFailed: 'No se pudo cambiar el modo.',
  agentWarnTitle: '¿Cambiar al modo {name}?',
  agentWarnDescription: 'Este modo deja que el agente trabaje por su cuenta: puede editar archivos, ejecutar comandos y, con acceso completo, salir del sandbox sin preguntar cada vez. Aun así puede consultarte dudas sobre el trabajo. Baja el nivel de acceso en el selector si quieres contenerlo. Continúa solo si confías en la tarea.',
  agentWarnAcknowledge: 'Entiendo los riesgos y quiero continuar',
  agentWarnCancel: 'Cancelar',
  agentWarnConfirm: 'Cambiar de modo',
  presetAgentName: 'Agent',
  presetAgentDescription: 'Agente líder autónomo: explora, edita, ejecuta comandos y delega en subagentes. El alcance lo fija el selector de acceso.',
  presetAskName: 'Ask',
  presetAskDescription: 'Respuestas y explicaciones de solo lectura. Investiga el código y la web sin cambiar nada.',
  presetPlanName: 'Plan',
  presetPlanDescription: 'Explora el proyecto y produce un plan completo antes de cambiar nada.',
  presetCreatorName: 'Creator',
  presetCreatorDescription: 'Acceso completo al equipo para crear plugins de Cordis y modificar TraceAgent.',
  customizeMenu: 'Personalizar agente…',
  customizeTitle: 'Personalizar agente',
  customizeIntro: 'Añade tus propias instrucciones a cada modo. Se agregan al prompt integrado del modo desde el siguiente mensaje.',
  customizePlaceholder: 'Por ejemplo: responde siempre en español, prefiere commits pequeños, nunca toques la carpeta /legacy.',
  customizeSave: 'Guardar',
  customizeCancel: 'Cancelar',
  customizeFailed: 'No se pudieron guardar tus instrucciones.',
  customizeClose: 'Cerrar',
}
