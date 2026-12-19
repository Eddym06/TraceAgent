/**
 * File text shared by a session and its subagents, so a subagent that reads a file its parent (or a
 * sibling) already read at the same version takes it from memory instead of the filesystem backend.
 * @module @eddym06/traceagent-tool-fs/src/read-shared
 */

import type { Context } from '@eddym06/cordis'
import type { FsTargetKey, FsVersion } from '@eddym06/traceagent-fs'
import type {} from '@eddym06/traceagent-session'

/** One cached file text. */
interface SharedText {
  readonly version: FsVersion
  readonly text: string
}

/**
 * A byte-bounded least-recently-used store of whole file texts, keyed by session tree, file target,
 * and version. A tree is a root session plus every subagent below it, found through
 * `header.parentSession`; sessions in different trees never share. A text is reused only at the
 * exact version the backend reports for the current call, after that call's own access checks, so
 * it never answers for a file that changed or that the caller may not read.
 *
 * This is not the "unchanged since your last read" memory: that one stays per session, because a
 * subagent never saw its parent's results and must get the text, not a note pointing at it.
 */
export class SharedReadText {
  private readonly texts = new Map<string, SharedText>()
  private readonly rootOf = new Map<string, string>()
  private bytes = 0

  /**
   * Forget a session's tree link when it is disposed, and a whole tree when its root is.
   * @param ctx - the plugin context the listener is scoped to.
   * @param maxBytes - the store's byte budget; one text may take at most a quarter of it.
   */
  constructor(ctx: Context, private readonly maxBytes: number) {
    ctx.on('session/disposed', (session) => {
      const root = this.rootOf.get(session.id)
      this.rootOf.delete(session.id)
      // A root that never read anything itself has no entry of its own but may still head a tree.
      if (root === undefined || root === session.id) this.dropTree(session.id)
    })
  }

  /**
   * The tree a session belongs to, learned from its parent link.
   * @param sessionId - the calling session.
   * @param parentSession - the session it was started from, if any.
   * @returns the id of the tree's root session.
   */
  treeOf(sessionId: string, parentSession: string | undefined): string {
    const known = this.rootOf.get(sessionId)
    if (known !== undefined) return known
    const root = parentSession === undefined ? sessionId : this.rootOf.get(parentSession) ?? parentSession
    this.rootOf.set(sessionId, root)
    return root
  }

  /**
   * Whether a text of this in-memory size may be stored: at most a quarter of the budget, so one
   * large file cannot evict everything else.
   * @param memoryBytes - the text's size in memory (two bytes per UTF-16 code unit).
   * @returns true when the text may be stored.
   */
  fits(memoryBytes: number): boolean {
    return memoryBytes <= this.maxBytes / 4
  }

  /**
   * The cached text of a target at this exact version.
   * @param tree - the caller's tree from {@link treeOf}.
   * @param target - the file's target key.
   * @param version - the version the backend reports now.
   * @returns the text, or `undefined` when it is not cached at this version.
   */
  get(tree: string, target: FsTargetKey, version: FsVersion): string | undefined {
    const key = `${tree}\n${target}`
    const entry = this.texts.get(key)
    if (entry === undefined) return undefined
    this.texts.delete(key)
    if (entry.version !== version) {
      this.bytes -= entry.text.length * 2
      return undefined
    }
    this.texts.set(key, entry)
    return entry.text
  }

  /**
   * Store a text, evicting the least recently used texts over the budget.
   * @param tree - the caller's tree from {@link treeOf}.
   * @param target - the file's target key.
   * @param version - the version the text was read at.
   * @param text - the whole file text.
   */
  set(tree: string, target: FsTargetKey, version: FsVersion, text: string): void {
    if (!this.fits(text.length * 2)) return
    const key = `${tree}\n${target}`
    const previous = this.texts.get(key)
    if (previous !== undefined) {
      this.texts.delete(key)
      this.bytes -= previous.text.length * 2
    }
    this.texts.set(key, { version, text })
    this.bytes += text.length * 2
    for (const [oldest, entry] of this.texts) {
      if (this.bytes <= this.maxBytes) break
      this.texts.delete(oldest)
      this.bytes -= entry.text.length * 2
    }
  }

  private dropTree(root: string): void {
    const prefix = `${root}\n`
    for (const [key, entry] of this.texts) {
      if (!key.startsWith(prefix)) continue
      this.texts.delete(key)
      this.bytes -= entry.text.length * 2
    }
    for (const [session, tree] of this.rootOf) {
      if (tree === root) this.rootOf.delete(session)
    }
  }
}
