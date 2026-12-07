/** Shell chrome and General-nav dictionaries; feature rows own their copy. */

/** The settings namespace key union. */
export type SettingsKey = keyof typeof en

/** English dictionary (the key-set source of truth). */
export const en = {
  'trigger': 'Settings',
  'title': 'Settings',
  'close': 'Close',
  'openDocument': 'Open configuration file',
  'openDocument.error': 'Could not open configuration file',
  'general.nav': 'General',
  'connection.error': 'Disconnected',
  'connection.retry': 'Reconnect now',
  'connection.connecting': 'Reconnecting',
  'connection.connected': 'Connected',
  'connection.reconnect': 'Disconnected, reconnect now',
  'connection.restart': 'Reconnecting automatically, reconnect now',
  'updater.title': 'Updates',
  'updater.description': 'Check Actualizador de TraceAgent on startup and rebuild only modified packages.',
  'updater.autoUpdate': 'Auto-update',
  'updater.check': 'Check',
  'updater.checking': 'Checking...',
  'updater.updateNow': 'Update',
  'updater.updating': 'Updating...',
  'updater.upToDate': 'Up to date',
  'updater.available': 'Update available',
  'updater.updated': 'Updated cleanly',
  'updater.error': 'Update check failed',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'trigger': 'Ajustes',
  'title': 'Ajustes',
  'close': 'Cerrar',
  'openDocument': 'Abrir el archivo de configuración',
  'openDocument.error': 'No se pudo abrir el archivo de configuración',
  'general.nav': 'General',
  'connection.error': 'Desconectado',
  'connection.retry': 'Reconectar ahora',
  'connection.connecting': 'Reconectando',
  'connection.connected': 'Conectado',
  'connection.reconnect': 'Desconectado; reconectar ahora',
  'connection.restart': 'Reconectando automáticamente; reconectar ahora',
  'updater.title': 'Actualizaciones',
  'updater.description': 'Comprueba Actualizador de TraceAgent al iniciar y recompila solo los paquetes modificados.',
  'updater.autoUpdate': 'Auto-actualizar',
  'updater.check': 'Comprobar',
  'updater.checking': 'Comprobando...',
  'updater.updateNow': 'Actualizar',
  'updater.updating': 'Actualizando...',
  'updater.upToDate': 'Al día',
  'updater.available': 'Actualización disponible',
  'updater.updated': 'Actualizado correctamente',
  'updater.error': 'Error al comprobar actualización',
}
