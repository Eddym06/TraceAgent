/** Typed English and Spanish copy owned by the Electron shell. */

export const en = {
  application: 'Application',
  startupFailed: 'TraceAgent could not start',
  startupLoading: 'Starting TraceAgent…',
  startupLoadingDescription: 'Your workspace will open when it is ready.',
  startupErrorDescription: 'Choose a recovery action below. Disabling third-party plugins retains their files.',
  startupReinstallAdvice: 'If application files are missing or damaged, close the application and reinstall it. Your tasks are stored separately.',
  startupConfigurationAdvice: 'Reset Desktop deletes all Desktop profile configuration and third-party plugins without a backup, then starts a fresh profile. Shared tasks and settings are retained.',
  restartApplication: 'Close and restart',
  resetConfiguration: 'Reset Desktop and retry',
  disableThirdPartyPlugins: 'Disable all third-party plugins and retry',
  pluginsMenu: 'Desktop Plugins…',
  pluginsMenuPackagedOnly: 'Desktop Plugins… (available in packaged applications)',
  checkUpdatesMenu: 'Check for Updates…',
  updateCheckFailedTitle: 'Update Check Failed',
  unknownError: 'Unknown error',
  updateCheckTitle: 'Check for Updates',
  updateCurrent: 'You already have the latest version.',
  updateTitle: 'TraceAgent Update',
  updateAvailable: 'An update is available',
  updateDetail: 'TraceAgent {version}\n\nThis release includes its matching ta version. The application will restart after installation.',
  installAndRestart: 'Install and Restart',
  later: 'Later',
  updateFailedTitle: 'Update Failed',
  pluginManagerTitle: 'Desktop Plugins',
  pluginWindowTitle: 'TraceAgent — Desktop Plugins',
  pluginManagerDescription: 'Plugins are installed only in the Desktop node_modules and are managed by the bundled pnpm.',
  refresh: 'Refresh',
  enable: 'Enable',
  disable: 'Disable',
  disabled: 'Disabled',
  retry: 'Retry startup',
  disableAll: 'Disable all plugins and retry',
  recoveryDescription: 'The backend could not start. Update or disable incompatible plugins, then retry. Installed plugins and configuration are retained.',
  changingActivation: 'Changing plugin activation…',
  npmPackage: 'npm package',
  install: 'Install',
  installed: 'Installed',
  noPlugins: 'No Desktop plugins are installed.',
  remove: 'Remove',
  confirmRemove: 'Confirm removal',
  update: 'Update',
  cancel: 'Cancel',
  targetVersion: 'Target version for {name}',
  removing: 'Removing {name}…',
  updating: 'Updating {name}…',
  installing: 'Installing {spec}…',
  operationComplete: 'Done. The Desktop backend has restarted.',
  refreshing: 'Refreshing…',
  refreshed: 'Plugin list refreshed.',
  loadingPlugins: 'Reading Desktop plugins…',
} as const

/** Every Desktop locale supplies the complete English key set. */
export type DesktopMessages = { readonly [Key in keyof typeof en]: string }

export const es = {
  application: 'Aplicación',
  startupFailed: 'TraceAgent no se pudo iniciar',
  startupLoading: 'Iniciando TraceAgent…',
  startupLoadingDescription: 'Tu espacio de trabajo se abrirá cuando esté listo.',
  startupErrorDescription: 'Elige una acción de recuperación abajo. Desactivar los plugins de terceros conserva sus archivos.',
  startupReinstallAdvice: 'Si faltan o están dañados los archivos de la aplicación, ciérrala y vuelve a instalarla. Tus tareas se guardan por separado.',
  startupConfigurationAdvice: 'Restablecer Desktop elimina toda la configuración del perfil de escritorio y los plugins de terceros sin copia de seguridad, y después inicia un perfil nuevo. Las tareas y los ajustes compartidos se conservan.',
  restartApplication: 'Cerrar y reiniciar',
  resetConfiguration: 'Restablecer Desktop y reintentar',
  disableThirdPartyPlugins: 'Desactivar todos los plugins de terceros y reintentar',
  pluginsMenu: 'Plugins de escritorio…',
  pluginsMenuPackagedOnly: 'Plugins de escritorio… (disponible en aplicaciones empaquetadas)',
  checkUpdatesMenu: 'Buscar actualizaciones…',
  updateCheckFailedTitle: 'Error al buscar actualizaciones',
  unknownError: 'Error desconocido',
  updateCheckTitle: 'Buscar actualizaciones',
  updateCurrent: 'Ya tienes la versión más reciente.',
  updateTitle: 'Actualización de TraceAgent',
  updateAvailable: 'Hay una actualización disponible',
  updateDetail: 'TraceAgent {version}\n\nEsta versión incluye su ta correspondiente. La aplicación se reiniciará después de instalarla.',
  installAndRestart: 'Instalar y reiniciar',
  later: 'Más tarde',
  updateFailedTitle: 'La actualización falló',
  pluginManagerTitle: 'Plugins de escritorio',
  pluginWindowTitle: 'TraceAgent — Plugins de escritorio',
  pluginManagerDescription: 'Los plugins solo se instalan en el node_modules de Desktop y los gestiona el pnpm incluido.',
  refresh: 'Actualizar',
  enable: 'Activar',
  disable: 'Desactivar',
  disabled: 'Desactivado',
  retry: 'Reintentar el inicio',
  disableAll: 'Desactivar todos los plugins y reintentar',
  recoveryDescription: 'El backend no pudo iniciarse. Actualiza o desactiva los plugins incompatibles y reintenta. Los plugins instalados y la configuración se conservan.',
  changingActivation: 'Cambiando la activación del plugin…',
  npmPackage: 'paquete npm',
  install: 'Instalar',
  installed: 'Instalado',
  noPlugins: 'No hay plugins de escritorio instalados.',
  remove: 'Quitar',
  confirmRemove: 'Confirmar y quitar',
  update: 'Actualizar',
  cancel: 'Cancelar',
  targetVersion: 'Versión de destino de {name}',
  removing: 'Quitando {name}…',
  updating: 'Actualizando {name}…',
  installing: 'Instalando {spec}…',
  operationComplete: 'Listo. El backend de Desktop se ha reiniciado.',
  refreshing: 'Actualizando…',
  refreshed: 'Lista de plugins actualizada.',
  loadingPlugins: 'Leyendo los plugins de escritorio…',
} as const satisfies DesktopMessages

/** Locale payload exposed to the Desktop-owned renderer. */
export interface DesktopLocale {
  readonly id: 'en' | 'es'
  readonly messages: DesktopMessages
}

/** Resolve Electron's locale to one shipped Desktop dictionary. */
export function resolveDesktopLocale(locale: string): DesktopLocale {
  return locale.toLowerCase().startsWith('es')
    ? { id: 'es', messages: es }
    : { id: 'en', messages: en }
}

/** Replace named placeholders in one locale-owned message. */
export function formatDesktopMessage(
  message: string,
  values: Readonly<Record<string, string>>,
): string {
  return message.replaceAll(/\{([^{}]+)\}/gu, (placeholder, key: string) => values[key] ?? placeholder)
}
