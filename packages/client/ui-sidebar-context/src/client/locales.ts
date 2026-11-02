/**
 * `sidebarContext` namespace dictionaries, and the namespace's declaration.
 *
 * The namespace merge lives with its key set so that any module naming
 * `TranslateNS<'sidebarContext'>` or `PropsLocale<'sidebarContext'>` needs only this file.
 */
import type {} from '@eddym06/traceagent-client-ui-slots'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Context tab type name, guide entry, occupancy copy, and the MCP tools block. */
    sidebarContext: SidebarContextKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'sidebarContext'

/** The sidebarContext namespace key union. */
export type SidebarContextKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  'type.label': 'Context',
  'guide.title': 'Context',
  'guide.description': 'How full the context is, and the tools the agent can call',
  'body.window': 'Context window',
  'body.aria': '{percent} of context used',
  'body.used': 'of context used',
  'body.empty': 'Usage appears after the first response.',
  'body.system': 'System prompt',
  'body.tools': 'Tool definitions',
  'body.messages': 'Messages',
  'mcp.title': 'MCP Tools',
  'mcp.loading': 'Reading…',
  'mcp.error': 'The MCP servers could not be read.',
  'mcp.empty': 'No MCP servers are configured.',
  'mcp.toolCount.one': '{count} tool',
  'mcp.toolCount.other': '{count} tools',
  'mcp.notConnected': 'Not connected',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'type.label': 'Contexto',
  'guide.title': 'Contexto',
  'guide.description': 'Cuánto contexto se ha usado y las herramientas que el agente puede llamar',
  'body.window': 'Ventana de contexto',
  'body.aria': '{percent} del contexto utilizado',
  'body.used': 'del contexto utilizado',
  'body.empty': 'El uso aparece tras la primera respuesta.',
  'body.system': 'Prompt del sistema',
  'body.tools': 'Definiciones de herramientas',
  'body.messages': 'Mensajes',
  'mcp.title': 'Herramientas MCP',
  'mcp.loading': 'Leyendo…',
  'mcp.error': 'No se pudieron leer los servidores MCP.',
  'mcp.empty': 'No hay servidores MCP configurados.',
  'mcp.toolCount.one': '{count} herramienta',
  'mcp.toolCount.other': '{count} herramientas',
  'mcp.notConnected': 'Sin conexión',
}
