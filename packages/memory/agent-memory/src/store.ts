/**
 * `ctx.agentMemory`: the durable, workspace-scoped notebook a running agent
 * can write to and read back across sessions. One flat domain table holds
 * every entry from every workspace; `list`/`remember`/`forget` all take the
 * caller's `scope` string explicitly rather than assuming a single active
 * workspace, since several agents in several workspaces can share one process.
 * @module @eddym06/traceagent-agent-memory/src/store
 */

import { randomUUID } from 'node:crypto'
import { Context, Service } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { KvTable } from '@eddym06/traceagent-storage-domain'
import { agentMemoryDomainSpec, MemoryEntryId } from './spec.ts'
import type { MemoryEntryRecord } from './spec.ts'

/** Entries kept per distinct scope before `remember` refuses a new one. */
export const MAX_ENTRIES_PER_SCOPE = 40
/** Longest `text` a single entry may hold. */
export const MAX_ENTRY_TEXT_LENGTH = 2000

/**
 * Scope string of the global notebook shared by every workspace. It starts with
 * a NUL character, which no `header.cwd` path can contain, so it never equals a
 * workspace scope and needs no schema change.
 */
export const GLOBAL_MEMORY_SCOPE = '\u0000global'

/** One entry as handed back to a caller: id plus the durable fields. */
export interface MemoryEntry {
  readonly id: MemoryEntryId
  readonly text: string
  readonly createdAt: string
  readonly updatedAt: string
}

/** `remember` refused because `id` was supplied but names no entry in this scope. */
export class MemoryEntryNotFoundError extends Error {
  /**
   * @param id - The id that named no entry.
   */
  constructor(readonly id: string) {
    super(`memory entry '${id}' does not exist in this memory scope`)
    this.name = 'MemoryEntryNotFoundError'
  }
}

/** `remember` refused a new entry because the scope already holds the maximum. */
export class MemoryCapacityError extends Error {
  constructor() {
    super(`this memory scope already holds the maximum of ${String(MAX_ENTRIES_PER_SCOPE)} memory entries`)
    this.name = 'MemoryCapacityError'
  }
}

/** `remember` refused text outside the accepted length. */
export class MemoryTextInvalidError extends Error {
  constructor(readonly reason: 'empty' | 'too_long') {
    super(
      reason === 'empty'
        ? 'memory text must be non-empty after trimming'
        : `memory text must be at most ${String(MAX_ENTRY_TEXT_LENGTH)} characters`,
    )
    this.name = 'MemoryTextInvalidError'
  }
}

declare module '@eddym06/cordis' {
  interface Context {
    agentMemory: AgentMemoryStore
  }
}

/**
 * Durable cross-session notebook, one flat table over the domain data form.
 * Entries are addressed by an opaque id and tagged with the caller's scope
 * string; every public method takes that scope explicitly.
 */
export class AgentMemoryStore extends Service {
  static inject = ['storageDomain']
  static Config: z<{ learnProfile: boolean }> = z.object({ learnProfile: z.boolean().default(true) })

  /** Whether this deployment lets a model request update the user profile after typed turns. */
  readonly learnProfile: boolean

  private table?: KvTable<MemoryEntryId, MemoryEntryRecord>

  constructor(ctx: Context, config: { learnProfile?: boolean } = {}) {
    super(ctx, 'agentMemory')
    this.learnProfile = config.learnProfile ?? true
  }

  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(agentMemoryDomainSpec)
    this.ctx.effect(() => () => domain.close(), 'agentMemory.domainClose')
    this.table = domain.table('entries')
  }

  /**
   * Every entry tagged with `scope`, most recently updated first.
   * @param scope - Caller's scope string (typically the session's raw `header.cwd`).
   * @returns a fresh array; safe to hold across later writes.
   */
  list(scope: string): MemoryEntry[] {
    const entries: MemoryEntry[] = []
    for (const [id, record] of this.requireTable().entries()) {
      if (record.scope !== scope) continue
      entries.push({ id, text: record.text, createdAt: record.createdAt, updatedAt: record.updatedAt })
    }
    entries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    return entries
  }

  /**
   * Create a new entry, or overwrite an existing one's text when `id` is given.
   * @param scope - Caller's scope string.
   * @param text - Entry text; trimmed, must be non-empty and within {@link MAX_ENTRY_TEXT_LENGTH}.
   * @param id - When given, the exact existing entry (in this scope) to overwrite instead of creating one.
   * @returns the stored entry.
   * @throws {MemoryTextInvalidError} `text` is empty or too long after trimming.
   * @throws {MemoryEntryNotFoundError} `id` was given but names no entry in this scope.
   * @throws {MemoryCapacityError} a new entry would exceed {@link MAX_ENTRIES_PER_SCOPE} for this scope.
   */
  async remember(scope: string, text: string, id?: string): Promise<MemoryEntry> {
    const trimmed = text.trim()
    if (trimmed.length === 0) throw new MemoryTextInvalidError('empty')
    if (trimmed.length > MAX_ENTRY_TEXT_LENGTH) throw new MemoryTextInvalidError('too_long')
    const table = this.requireTable()
    const now = new Date().toISOString()

    if (id !== undefined) {
      const entryId = MemoryEntryId(id)
      const current = table.get(entryId)
      if (current === undefined || current.scope !== scope) throw new MemoryEntryNotFoundError(id)
      const updated = await table.update(entryId, record => ({ ...record, text: trimmed, updatedAt: now }))
      return { id: entryId, text: updated.text, createdAt: updated.createdAt, updatedAt: updated.updatedAt }
    }

    if (this.list(scope).length >= MAX_ENTRIES_PER_SCOPE) throw new MemoryCapacityError()
    const entryId = MemoryEntryId(randomUUID())
    const record: MemoryEntryRecord = { scope, text: trimmed, createdAt: now, updatedAt: now }
    await table.put(entryId, record)
    return { id: entryId, text: record.text, createdAt: record.createdAt, updatedAt: record.updatedAt }
  }

  /**
   * Delete one entry. Idempotent: an id absent from this scope, or absent
   * entirely, simply reports `false` rather than failing.
   * @param scope - Caller's scope string.
   * @param id - Entry id to remove.
   * @returns whether an entry was actually deleted.
   */
  async forget(scope: string, id: string): Promise<boolean> {
    const table = this.requireTable()
    const entryId = MemoryEntryId(id)
    const current = table.get(entryId)
    if (current === undefined || current.scope !== scope) return false
    return table.delete(entryId)
  }

  private requireTable(): KvTable<MemoryEntryId, MemoryEntryRecord> {
    if (this.table === undefined) throw new Error('agent memory store is not started yet')
    return this.table
  }
}

export default AgentMemoryStore
