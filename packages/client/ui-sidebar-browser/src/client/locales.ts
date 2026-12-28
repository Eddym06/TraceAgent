/**
 * `sidebarBrowser` namespace dictionaries, and the namespace's declaration.
 *
 * The namespace merge lives with its key set so that any module naming
 * `TranslateNS<'sidebarBrowser'>` or `PropsLocale<'sidebarBrowser'>` needs only this file.
 */
import type {} from '@eddym06/traceagent-client-ui-slots'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Browser tab type name, guide entry, frame title, and tool-row copy. */
    sidebarBrowser: SidebarBrowserKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'sidebarBrowser'

/** The sidebarBrowser namespace key union. */
export type SidebarBrowserKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  'type.label': 'Browser',
  'guide.title': 'Agent browser',
  'guide.description': 'Watch the page the agent is driving, live',
  'body.frame': 'Live view of the agent browser',
  'body.loading': 'Connecting to the agent browser…',
  'body.error': 'Could not connect to the agent browser view.',
  'body.retry': 'Retry',
  'subagent.browsing.one': 'Subagent browsing',
  'subagent.browsing.other': '{count} subagents browsing',
  'subagent.open': "Open the subagent's chat and watch its browser",
  'row.title': 'Browser',
  'row.running': 'Browser action running',
  'row.failed': 'Browser action failed',
  'row.stopped': 'Browser action stopped',
  'row.open': 'Open the Browser panel',
  'row.screenshot': 'Browser screenshot',
  'action.navigate': 'Open',
  'action.back': 'Back',
  'action.forward': 'Forward',
  'action.reload': 'Reload',
  'action.observe': 'Look at page',
  'action.screenshot': 'Screenshot',
  'action.click': 'Click',
  'action.hover': 'Hover',
  'action.type': 'Type into',
  'action.press': 'Press',
  'action.scroll': 'Scroll',
  'action.select': 'Select in',
  'action.fill': 'Fill form',
  'action.extract': 'Read content',
  'action.tabs': 'Tabs',
  'action.wait': 'Wait',
  'action.close': 'Close browser',
  'action.upload': 'Upload file',
  'action.drag': 'Drag',
  'action.eval': 'Run script',
  'action.dialog': 'Resolve dialog',
  'action.other': 'Action',
  'settings.profile.title': 'Keep browser logins',
  'settings.profile.description': "Keep the agent browser's cookies and logins between sessions. One session uses them at a time; the others start with a copy and do not save changes.",
  'settings.engine.title': 'Agent browser',
  'settings.engine.loading': 'Reading…',
  'settings.engine.unreadable': 'Could not read the browser details.',
  'settings.engine.idle': 'Not started yet. It will use Google Chrome or Microsoft Edge, whichever is installed.',
  'settings.engine.running': 'Running on {name} {version}.',
  'settings.engine.custom': 'Custom executable',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'type.label': 'Navegador',
  'guide.title': 'Navegador del agente',
  'guide.description': 'Mira en directo la página que controla el agente',
  'body.frame': 'Vista en directo del navegador del agente',
  'body.loading': 'Conectando con el navegador del agente…',
  'body.error': 'No se pudo conectar con la vista del navegador del agente.',
  'body.retry': 'Reintentar',
  'subagent.browsing.one': 'Subagente navegando',
  'subagent.browsing.other': '{count} subagentes navegando',
  'subagent.open': 'Abrir el chat del subagente y ver su navegador',
  'row.title': 'Navegador',
  'row.running': 'Acción del navegador en curso',
  'row.failed': 'La acción del navegador falló',
  'row.stopped': 'Acción del navegador detenida',
  'row.open': 'Abrir el panel del navegador',
  'row.screenshot': 'Captura de pantalla del navegador',
  'action.navigate': 'Abrir',
  'action.back': 'Atrás',
  'action.forward': 'Adelante',
  'action.reload': 'Recargar',
  'action.observe': 'Mirar la página',
  'action.screenshot': 'Captura de pantalla',
  'action.click': 'Hacer clic',
  'action.hover': 'Pasar el cursor',
  'action.type': 'Escribir en',
  'action.press': 'Pulsar',
  'action.scroll': 'Desplazar',
  'action.select': 'Seleccionar en',
  'action.fill': 'Rellenar formulario',
  'action.extract': 'Leer contenido',
  'action.tabs': 'Pestañas',
  'action.wait': 'Esperar',
  'action.close': 'Cerrar el navegador',
  'action.upload': 'Subir archivo',
  'action.drag': 'Arrastrar',
  'action.eval': 'Ejecutar script',
  'action.dialog': 'Resolver diálogo',
  'action.other': 'Acción',
  'settings.profile.title': 'Conservar sesiones del navegador',
  'settings.profile.description': 'Conserva las cookies y sesiones del navegador del agente entre sesiones. Las usa una sesión a la vez; las demás empiezan con una copia y no guardan cambios.',
  'settings.engine.title': 'Navegador del agente',
  'settings.engine.loading': 'Leyendo…',
  'settings.engine.unreadable': 'No se pudieron leer los datos del navegador.',
  'settings.engine.idle': 'Aún no se ha iniciado. Usará Google Chrome o Microsoft Edge, el que esté instalado.',
  'settings.engine.running': 'En ejecución con {name} {version}.',
  'settings.engine.custom': 'Ejecutable personalizado',
}
