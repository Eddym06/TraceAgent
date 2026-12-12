/**
 * `sidebarRight` namespace dictionaries.
 *
 * Everything a user reads in this column is here, including the strings handed
 * to the docking kit — the kit renders no copy of its own, so its whole
 * vocabulary is this package's to own and translate.
 */

/** Right-Sidebar dictionary key union. */
export type SidebarRightKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  'overview.title': 'Overview',
  'overview.extensions': 'MCP & Skills',
  'overview.extensions.empty': 'No MCP servers or skills yet.',
  'chrome.toggle': 'Toggle sidebar',
  'chrome.expand': 'Open sidebar',
  'chrome.expandAria': 'Open right sidebar',
  'chrome.collapse': 'Collapse sidebar',
  'chrome.collapseAria': 'Collapse right sidebar',
  'chrome.toFullscreen': 'Fullscreen',
  'chrome.exitFullscreen': 'Exit fullscreen',
  'dock.emptyPane': 'Empty pane',
  'dock.splitPane': 'Split',
  'dock.splitPaneDisabled': 'Two panes is the limit',
  'dock.splitPaneNarrow': 'Not enough width to split, widen the sidebar',
  'dock.closeTab': 'Close',
  'dock.addTab': 'New tab',
  'dock.dockFloat': 'Send back to the sidebar',
  'dock.closeFloat': 'Close',
  'dock.drop.center': 'Move here',
  'dock.drop.left': 'Add left split',
  'dock.drop.right': 'Add right split',
  'dock.drop.top': 'Add top split',
  'dock.drop.bottom': 'Add bottom split',
  'tab.guide.title': 'Start',
  'tab.unavailable': 'Nothing here can view this kind of content yet.',
  'update.restart': 'Restart to Update',
  'update.restarting': 'Updating...',
  'update.failed': 'Update failed',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'overview.title': 'Resumen',
  'overview.extensions': 'MCP y Skills',
  'overview.extensions.empty': 'Aún no hay servidores MCP ni skills.',
  'chrome.toggle': 'Alternar panel lateral',
  'chrome.expand': 'Abrir el panel lateral',
  'chrome.expandAria': 'Abrir el panel lateral derecho',
  'chrome.collapse': 'Contraer el panel lateral',
  'chrome.collapseAria': 'Contraer el panel lateral derecho',
  'chrome.toFullscreen': 'Pantalla completa',
  'chrome.exitFullscreen': 'Salir de pantalla completa',
  'dock.emptyPane': 'Panel vacío',
  'dock.splitPane': 'Dividir',
  'dock.splitPaneDisabled': 'Dos paneles es el límite',
  'dock.splitPaneNarrow': 'No hay suficiente ancho para dividir; amplía el panel lateral',
  'dock.closeTab': 'Cerrar',
  'dock.addTab': 'Nueva pestaña',
  'dock.dockFloat': 'Devolver al panel lateral',
  'dock.closeFloat': 'Cerrar',
  'dock.drop.center': 'Mover aquí',
  'dock.drop.left': 'Añadir división a la izquierda',
  'dock.drop.right': 'Añadir división a la derecha',
  'dock.drop.top': 'Añadir división arriba',
  'dock.drop.bottom': 'Añadir división abajo',
  'tab.guide.title': 'Inicio',
  'tab.unavailable': 'Nada aquí puede mostrar este tipo de contenido todavía.',
  'update.restart': 'Reiniciar para actualizar',
  'update.restarting': 'Actualizando...',
  'update.failed': 'No se pudo actualizar',
}
