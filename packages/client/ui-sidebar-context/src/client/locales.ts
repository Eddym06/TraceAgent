/**
 * `sidebarContext` namespace dictionaries, and the namespace's declaration.
 *
 * The namespace merge lives with its key set so that any module naming
 * `TranslateNS<'sidebarContext'>` or `PropsLocale<'sidebarContext'>` needs only this file.
 */
import type {} from '@eddym06/traceagent-client-ui-slots'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Overview Context row: occupancy copy and the MCP and skill token blocks. */
    sidebarContext: SidebarContextKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'sidebarContext'

/** The sidebarContext namespace key union. */
export type SidebarContextKey = keyof typeof en

/** English dictionary and key-set source of truth. */
export const en = {
  'row.label': 'Context',
  'body.aria': '{percent} of context used',
  'body.used': 'of context used',
  'body.empty': 'Usage appears after the first response.',
  'body.system': 'System prompt',
  'body.tools': 'Tool definitions',
  'body.messages': 'Messages',
  'mcp.title': 'MCP Tools',
  'mcp.total': '~{tokens} tokens',
  'mcp.serverTokens': '~{tokens}',
  'mcp.loading': 'Reading…',
  'mcp.error': 'The MCP servers could not be read.',
  'mcp.none': 'No MCP tools in use.',
  'mcp.notConnected': 'Not connected',
  'skills.title': 'Skills',
  'skills.total': '~{tokens} tokens',
  'skills.itemTokens': '~{tokens}',
  'skills.loading': 'Reading…',
  'skills.error': 'The skills could not be read.',
  'skills.none': 'No skills the model can load.',
  'skills.userOnly': 'Only you can start it',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'row.label': 'Contexto',
  'body.aria': '{percent} del contexto utilizado',
  'body.used': 'del contexto utilizado',
  'body.empty': 'El uso aparece tras la primera respuesta.',
  'body.system': 'Prompt del sistema',
  'body.tools': 'Definiciones de herramientas',
  'body.messages': 'Mensajes',
  'mcp.title': 'Herramientas MCP',
  'mcp.total': '~{tokens} tokens',
  'mcp.serverTokens': '~{tokens}',
  'mcp.loading': 'Leyendo…',
  'mcp.error': 'No se pudieron leer los servidores MCP.',
  'mcp.none': 'No hay herramientas MCP en uso.',
  'mcp.notConnected': 'Sin conexión',
  'skills.title': 'Skills',
  'skills.total': '~{tokens} tokens',
  'skills.itemTokens': '~{tokens}',
  'skills.loading': 'Leyendo…',
  'skills.error': 'No se pudieron leer las skills.',
  'skills.none': 'No hay skills que el modelo pueda cargar.',
  'skills.userOnly': 'Solo tú puedes iniciarla',
}
