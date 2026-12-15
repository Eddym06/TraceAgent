/** Typed preload operations exposed only by the Electron shell. */

import type { DesktopPluginRecord } from './project-manager.ts'
import type { DesktopLocale } from './locale.ts'
import type { DesktopBackendState } from './backend-controller.ts'

/** IPC channel names kept private to the desktop application bundle. */
export const DESKTOP_IPC = {
  localeGet: 'traceagent-desktop:locale-get',
  pluginsList: 'traceagent-desktop:plugins-list',
  pluginsAdd: 'traceagent-desktop:plugins-add',
  pluginsRemove: 'traceagent-desktop:plugins-remove',
  pluginsUpdate: 'traceagent-desktop:plugins-update',
  pluginsToggle: 'traceagent-desktop:plugins-toggle',
  pluginsDisableAll: 'traceagent-desktop:plugins-disable-all',
  backendStatus: 'traceagent-desktop:backend-status',
  backendRetry: 'traceagent-desktop:backend-retry',
  applicationRestart: 'traceagent-desktop:application-restart',
  configurationReset: 'traceagent-desktop:configuration-reset',
  backendState: 'traceagent-desktop:backend-state',
  updatesCheck: 'traceagent-desktop:updates-check',
  updatesInstall: 'traceagent-desktop:updates-install',
  updatesState: 'traceagent-desktop:updates-state',
} as const

/** Bytes of the release artifact received so far, as reported by the updater while it downloads. */
export interface DesktopUpdateProgress {
  readonly percent: number
  readonly transferred: number
  readonly total: number
  readonly bytesPerSecond: number
}

/** Desktop release update state rendered by desktop-owned UI. */
export interface DesktopUpdateState {
  readonly phase: 'idle' | 'checking' | 'available' | 'installing' | 'ready' | 'error'
  readonly version?: string
  readonly message?: string
  /** Present only while the release downloads. */
  readonly progress?: DesktopUpdateProgress
}

/** Narrow bridge exposed through context isolation. */
export interface TaDesktopApi {
  readonly protocolVersion: 1
  locale(): Promise<DesktopLocale>
  readonly plugins: {
    list(): Promise<readonly DesktopPluginRecord[]>
    add(spec: string): Promise<void>
    remove(name: string): Promise<void>
    update(name: string, version: string): Promise<void>
    toggle(name: string, enabled: boolean): Promise<void>
    disableAll(): Promise<void>
  }
  readonly backend: {
    status(): Promise<DesktopBackendState>
    retry(): Promise<void>
    subscribe(listener: (state: DesktopBackendState) => void): () => void
  }
  readonly updates: {
    check(): Promise<DesktopUpdateState>
    install(): Promise<void>
    subscribe(listener: (state: DesktopUpdateState) => void): () => void
  }
}

/** Startup-page controls, unavailable to backend-provided application documents. */
export interface TaDesktopStartupApi extends Pick<TaDesktopApi, 'protocolVersion' | 'locale'> {
  readonly backend: Omit<TaDesktopApi['backend'], 'retry'>
  readonly updates: Pick<TaDesktopApi['updates'], 'subscribe'>
  disablePlugins(): Promise<void>
  restart(): Promise<void>
  resetConfiguration(): Promise<void>
}
