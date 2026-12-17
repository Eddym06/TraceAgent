/**
 * Per-session memory of the read windows whose full text is still in the model's context, so a
 * repeated `read` of an unchanged window answers with one line instead of the same text again.
 * @module @eddym06/traceagent-tool-fs/src/read-cache
 */

import type { Context } from '@eddym06/cordis'
import type { FsVersion } from '@eddym06/traceagent-fs'
import type { SessionEvent } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-session'

/** What the model was shown for one read window. */
export interface ReadCacheEntry {
  /** The file version the window was read at. */
  readonly version: FsVersion
  /** The first line the window showed. */
  readonly offset: number
  /** The last line the window showed (`offset - 1` for an empty window). */
  readonly endLine: number
  /** The file's line count when it was read. */
  readonly totalLines: number
}

/** A read whose result has not reached the session log yet. */
interface PendingRead {
  readonly key: string
  readonly entry: ReadCacheEntry
  /** The exact model-facing text the result must carry to count as seen. */
  readonly text: string
}

/**
 * The key one read window is remembered by.
 * @param displayPath - the resolved target's display path.
 * @param offset - the window's first line.
 * @param limit - the window's line limit.
 * @returns a key that differs whenever the path or the requested window does.
 */
export function readCacheKey(displayPath: string, offset: number, limit: number): string {
  return `${displayPath}\n${offset}\n${limit}`
}

/**
 * Remembers, per session, the read results the model has actually been shown. A window is
 * remembered only once its `tool/result` lands in the session log with the exact text the read
 * produced, so a result another plugin replaced or spilled is never treated as seen. Any surface
 * replacement in the session (compaction or a pruned tool result) forgets the whole session,
 * because the earlier text may no longer be in context.
 */
export class ReadCache {
  private readonly seen = new Map<string, Map<string, ReadCacheEntry>>()
  private readonly pending = new Map<string, Map<string, PendingRead>>()

  /**
   * Subscribe to the session events that confirm or invalidate remembered windows.
   * @param ctx - the plugin context the listeners are scoped to.
   */
  constructor(ctx: Context) {
    ctx.on('session/event', (session, event) => {
      this.observe(session.id, event)
    })
    ctx.on('session/disposed', (session) => {
      this.forget(session.id)
    })
  }

  /**
   * The remembered window for this key, when it was read at this exact version.
   * @param sessionId - the calling session.
   * @param key - the window key from {@link readCacheKey}.
   * @param version - the file's current version.
   * @returns the entry, or `undefined` when the window was not seen or the file changed since.
   */
  lookup(sessionId: string, key: string, version: FsVersion): ReadCacheEntry | undefined {
    const entry = this.seen.get(sessionId)?.get(key)
    return entry !== undefined && entry.version === version ? entry : undefined
  }

  /**
   * Hold a finished read until its result is logged.
   * @param sessionId - the calling session.
   * @param callId - the read's tool-call id, matched against the logged result.
   * @param key - the window key from {@link readCacheKey}.
   * @param entry - what the model is about to be shown.
   * @param text - the exact model-facing text of the result.
   */
  expect(sessionId: string, callId: string, key: string, entry: ReadCacheEntry, text: string): void {
    let calls = this.pending.get(sessionId)
    if (calls === undefined) {
      calls = new Map()
      this.pending.set(sessionId, calls)
    }
    calls.set(callId, { key, entry, text })
  }

  /**
   * Drop everything remembered for a session.
   * @param sessionId - the session to forget.
   */
  forget(sessionId: string): void {
    this.seen.delete(sessionId)
    this.pending.delete(sessionId)
  }

  private observe(sessionId: string, event: SessionEvent): void {
    if (event.surfaceOp !== undefined && event.surfaceOp !== 'append') {
      this.forget(sessionId)
      return
    }
    if (event.type !== 'tool/result') return
    const block = event.data.message.content[0]
    const calls = this.pending.get(sessionId)
    const read = calls?.get(block.toolCallId)
    if (calls === undefined || read === undefined) return
    calls.delete(block.toolCallId)
    const only = block.content.length === 1 ? block.content[0] : undefined
    if (block.isError === true || only?.type !== 'text' || only.text !== read.text) return
    let windows = this.seen.get(sessionId)
    if (windows === undefined) {
      windows = new Map()
      this.seen.set(sessionId, windows)
    }
    windows.set(read.key, read.entry)
  }
}
