/**
 * Browser half: register `browser` as a right-Sidebar tab type and the `browser_*` tool rows.
 *
 * Two-stage registration as `ui-sidebar-files` does it: the type into `ctx.sidebarRightTabs`, the body into the
 * keyed `sidebar.right.pane.tab` seat and the chip title into `sidebar.right.pane.tab.title`, both under the
 * type's `id`. The tool rows register under each `browser_*` wire name; a live call opens the tab once per
 * session, so the user sees the page the agent is driving without asking for it.
 */
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-settings/client'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type {} from '@eddym06/traceagent-client-ui-theme/client'
import type {} from '@eddym06/traceagent-client-ui-tool/client'
import { BROWSER_ID, BROWSER_KIND, browserDefinition } from './definition.tsx'
import { createBrowserBody, type BrowserTheme, type ElementComment } from './BrowserBody.tsx'
import { BROWSER_TOOLS, createBrowserRow } from './BrowserRow.tsx'
import { BrowserEngineRow } from './BrowserEngineRow.tsx'
import { BrowserProfileRow, type BrowserProfileRowInjected } from './BrowserProfileRow.tsx'
import { BrowserTitle } from './BrowserTitle.tsx'
import { agentBrowserLink, createLinkRequests } from './link-requests.ts'
import { en, NS, es } from './locales.ts'

export type { SidebarBrowserKey } from './locales.ts'
export type { BrowserBodyProps, BrowserTheme, BrowserThemeFace, ElementComment } from './BrowserBody.tsx'
export type { CallDescription } from './BrowserRow.tsx'
export { viewerUrl } from './BrowserBody.tsx'
export { describeCall } from './BrowserRow.tsx'

/** Required browser services: the tab registry, slots, locale, and the theme. */
export const inject = ['slots', 'locale', 'settingsScope', 'sidebarRight', 'sidebarRightTabs', 'theme']

/**
 * Client plugin body: register the type, its dictionaries, its body, its chip title, and the tool rows.
 * @param ctx - client root context carrying the registry, the slots, and the theme.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.sidebarRightTabs.register(browserDefinition(t)), 'ui-sidebar-browser: browser type')
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-sidebar-browser: dictionaries')

  const scheme = (): BrowserTheme => ctx.theme.getTheme().active.colorScheme
  const links = createLinkRequests()
  const sendElementComment = (sessionId: string, payload: ElementComment): void => {
    const reader = ctx as unknown as {
      get: (name: string) => {
        scope?: (id: string) => { get: (name: string) => { send?: (text: string) => Promise<void> } | undefined } | undefined
      } | undefined
    }
    const sessions = reader.get('sessions')
    const conversation = sessions?.scope?.(sessionId)?.get('conversation')
    if (conversation?.send === undefined) return
    const lines = [
      payload.url ? `[Browser element @ ${payload.url}]` : '[Browser element]',
      `Selector: \`${payload.element.selector}\``,
      ...payload.element.text ? [`Text: "${payload.element.text}"`] : [],
      ...payload.element.html ? [`HTML: \`${payload.element.html}\``] : [],
      '',
      payload.comment,
    ]
    void conversation.send(lines.join('\n'))
  }
  const BrowserBody = createBrowserBody({
    current: scheme,
    subscribe: listener => ctx.on('theme/change', () => { listener(scheme()) }),
  }, links, sendElementComment)
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: BROWSER_ID, locale: NS },
    BrowserBody,
  )), 'ui-sidebar-browser: browser tab body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: BROWSER_ID },
    BrowserTitle,
  )), 'ui-sidebar-browser: browser tab title')

  // Whether the agent browser keeps its logins is a durable user choice; the Host plugin that owns the
  // browser reads it each time a session opens one.
  const profile = ctx.settingsScope.bind<{ persistentProfile?: boolean }>({ namespace: 'browser' })
  const profileInjected: BrowserProfileRowInjected = {
    subscribe: listener => profile.subscribe(listener),
    read: () => profile.getSnapshot().value?.persistentProfile,
    write: (keep) => { void profile.set('persistentProfile', keep) },
  }
  ctx.effect(() => ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'browser-profile',
    order: 14,
    locale: NS,
    inject: () => profileInjected,
  }, BrowserProfileRow)), 'ui-sidebar-browser: persistent profile setting')
  ctx.effect(() => ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'browser-engine',
    order: 15,
    locale: NS,
  }, BrowserEngineRow)), 'ui-sidebar-browser: engine in use')

  const opened = new Set<string>()
  const open = (): void => { ctx.sidebarRight.openTab(BROWSER_KIND) }
  const openUrl = (url: string): void => { links.request(url); open() }
  const BrowserRow = createBrowserRow({
    openOnce: (sessionId) => {
      if (opened.has(sessionId)) return
      opened.add(sessionId)
      open()
    },
    open,
    openUrl,
  })
  // A link the agent left in the chat opens in its browser, where the user can watch it continue from there.
  ctx.effect(() => {
    const onClick = (event: MouseEvent): void => {
      const url = agentBrowserLink(event, window.location.origin)
      if (url === undefined) return
      event.preventDefault()
      openUrl(url)
    }
    document.addEventListener('click', onClick, true)
    return () => { document.removeEventListener('click', onClick, true) }
  }, 'ui-sidebar-browser: chat links open in the agent browser')
  ctx.effect(() => ctx.slots.inject('tool.call.toolview', function* () {
    for (const key of BROWSER_TOOLS) {
      yield ctx.slots.register({ name: 'tool.call.toolview', key, locale: NS }, BrowserRow)
    }
  }), 'ui-sidebar-browser: browser tool rows')
}
