/**
 * Wire types shared by the browser engine (host) and the Browser tab (client).
 * Types only: the client imports this module with no engine code.
 * @module @eddym06/traceagent-tool-browser/types
 */

/** One rrweb event as recorded, or a harness annotation (`type` 5, custom). */
export interface RecordedEvent {
  readonly type: number
  readonly data: unknown
  readonly timestamp: number
}

/** A chunk of the live stream for one tab. */
export interface ReplayPull {
  readonly tabId: string
  readonly events: readonly RecordedEvent[]
  /** Cursor to send back as `since`. */
  readonly next: number
  /** The client must discard its player state: `events` restart from a full snapshot. */
  readonly reset: boolean
}

/** What the tab strip shows for one tab. */
export interface BrowserTabInfo {
  readonly id: string
  readonly url: string
  readonly title: string
  readonly active: boolean
}

/** One action the agent took, for the timeline beside the live view. */
export interface BrowserActionEntry {
  readonly seq: number
  readonly time: number
  readonly tool: string
  readonly label: string
  readonly ok: boolean
  readonly ms: number
  readonly tabId: string
  readonly state: 'running' | 'waiting' | 'done' | 'unchanged' | 'error'
  readonly detail?: string
  readonly url?: string
}

/** Everything the UI needs besides the event stream. */
export interface BrowserStatus {
  readonly open: boolean
  /** The browser closed, and these are its last tabs and actions, kept so the viewer can still show them. */
  readonly ended?: boolean
  readonly activeTabId: string | undefined
  readonly tabs: readonly BrowserTabInfo[]
  readonly actions: readonly BrowserActionEntry[]
  readonly viewport: { readonly width: number; readonly height: number }
}
