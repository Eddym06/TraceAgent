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

/** Simplified Chinese dictionary and key-set source of truth. */
export const zh = {
  'type.label': '浏览器',
  'guide.title': '智能体浏览器',
  'guide.description': '实时查看智能体正在操作的网页',
  'body.frame': '智能体浏览器实时画面',
  'row.title': '浏览器',
  'row.running': '浏览器操作进行中',
  'row.failed': '浏览器操作失败',
  'row.stopped': '浏览器操作已中止',
  'row.open': '打开浏览器面板',
  'settings.profile.title': '保留浏览器登录状态',
  'settings.profile.description': '在会话之间保留智能体浏览器的 Cookie 和登录状态。同一时间只有一个会话可以使用该配置。',
  'settings.engine.title': '智能体使用的浏览器',
  'settings.engine.loading': '正在读取…',
  'settings.engine.unreadable': '无法读取浏览器信息。',
  'settings.engine.idle': '尚未启动。将使用已安装的 Google Chrome 或 Microsoft Edge。',
  'settings.engine.running': '正在使用 {name} {version}。',
  'settings.engine.custom': '自定义可执行文件',
  'row.screenshot': '浏览器截图',
  'action.navigate': '打开',
  'action.back': '后退',
  'action.forward': '前进',
  'action.reload': '刷新',
  'action.observe': '查看页面',
  'action.screenshot': '截图',
  'action.click': '点击',
  'action.hover': '悬停',
  'action.type': '输入',
  'action.press': '按键',
  'action.scroll': '滚动',
  'action.select': '选择',
  'action.extract': '读取内容',
  'action.tabs': '标签页',
  'action.wait': '等待',
  'action.close': '关闭浏览器',
  'action.upload': '上传文件',
  'action.drag': '拖动',
  'action.eval': '运行脚本',
  'action.dialog': '处理对话框',
  'action.other': '操作',
} satisfies Record<string, string>

/** The sidebarBrowser namespace key union. */
export type SidebarBrowserKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'type.label': 'Browser',
  'guide.title': 'Agent browser',
  'guide.description': 'Watch the page the agent is driving, live',
  'body.frame': 'Live view of the agent browser',
  'row.title': 'Browser',
  'row.running': 'Browser action running',
  'row.failed': 'Browser action failed',
  'row.stopped': 'Browser action stopped',
  'row.open': 'Open the Browser panel',
  'settings.profile.title': 'Keep browser logins',
  'settings.profile.description': "Keep the agent browser's cookies and logins between sessions. Only one session can use the profile at a time.",
  'settings.engine.title': 'Agent browser',
  'settings.engine.loading': 'Reading…',
  'settings.engine.unreadable': 'Could not read the browser details.',
  'settings.engine.idle': 'Not started yet. It will use Google Chrome or Microsoft Edge, whichever is installed.',
  'settings.engine.running': 'Running on {name} {version}.',
  'settings.engine.custom': 'Custom executable',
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
  'action.extract': 'Read content',
  'action.tabs': 'Tabs',
  'action.wait': 'Wait',
  'action.close': 'Close browser',
  'action.upload': 'Upload file',
  'action.drag': 'Drag',
  'action.eval': 'Run script',
  'action.dialog': 'Resolve dialog',
  'action.other': 'Action',
} satisfies Record<SidebarBrowserKey, string>

/** Spanish dictionary (partial: missing keys fall back to English). */
export const es: Partial<Record<SidebarBrowserKey, string>> = {
  'type.label': 'Navegador',
  'guide.title': 'Navegador del agente',
  'guide.description': 'Observa en vivo la página que controla el agente',
  'body.frame': 'Vista en vivo del navegador del agente',
  'row.title': 'Navegador',
  'row.running': 'Acción de navegador en curso',
  'row.failed': 'Falló la acción del navegador',
  'row.stopped': 'Acción del navegador detenida',
  'row.open': 'Abrir el panel del navegador',
  'settings.profile.title': 'Conservar sesiones del navegador',
  'settings.profile.description': 'Conserva las cookies y sesiones del navegador del agente entre sesiones. Solo una sesión puede usar el perfil a la vez.',
  'settings.engine.title': 'Navegador del agente',
  'settings.engine.loading': 'Leyendo…',
  'settings.engine.unreadable': 'No se pudieron leer los datos del navegador.',
  'settings.engine.idle': 'Aún no se ha iniciado. Usará Google Chrome o Microsoft Edge, el que esté instalado.',
  'settings.engine.running': 'En ejecución con {name} {version}.',
  'settings.engine.custom': 'Ejecutable personalizado',
  'row.screenshot': 'Captura del navegador',
  'action.navigate': 'Abrir',
  'action.back': 'Atrás',
  'action.forward': 'Adelante',
  'action.reload': 'Recargar',
  'action.observe': 'Mirar la página',
  'action.screenshot': 'Captura',
  'action.click': 'Clic',
  'action.hover': 'Pasar el cursor',
  'action.type': 'Escribir en',
  'action.press': 'Pulsar',
  'action.scroll': 'Desplazar',
  'action.select': 'Seleccionar en',
  'action.extract': 'Leer contenido',
  'action.tabs': 'Pestañas',
  'action.wait': 'Esperar',
  'action.close': 'Cerrar navegador',
  'action.upload': 'Subir archivo',
  'action.drag': 'Arrastrar',
  'action.eval': 'Ejecutar script',
  'action.dialog': 'Resolver diálogo',
  'action.other': 'Acción',
}
