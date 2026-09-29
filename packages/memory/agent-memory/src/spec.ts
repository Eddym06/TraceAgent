/**
 * The agent-memory domain declaration: record schema and the `defineDomain` spec
 * the store opens. Entries are not scoped by a dedicated table per workspace —
 * one flat table holds every entry, tagged with the `scope` it belongs to
 * (the owning session's raw `header.cwd`), the same string-equality scoping
 * `@eddym06/traceagent-session-reference` already uses for "same workspace".
 * @module @eddym06/traceagent-agent-memory/src/spec
 */

import { z } from 'zod'
import type { Branded } from '@eddym06/traceagent-brand'
import { brandString } from '@eddym06/traceagent-brand'
import { defineDomain, domainTable } from '@eddym06/traceagent-storage-domain'

/** Identifies one durable memory entry. */
export type MemoryEntryId = Branded<'MemoryEntryId'>

/**
 * Brand a string as a {@link MemoryEntryId}.
 * @param id - Raw entry id string.
 * @returns the same string, branded at compile time.
 */
export function MemoryEntryId(id: string): MemoryEntryId {
  return brandString<MemoryEntryId>(id)
}

/**
 * Durable shape of one memory entry. `scope` is the owning session's raw
 * `header.cwd` at write time (empty string when the session had none);
 * timestamps are ISO-8601 strings.
 */
export const memoryEntryRecord = z.object({
  scope: z.string(),
  text: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
})

/** One stored memory entry, inferred from {@link memoryEntryRecord}. */
export type MemoryEntryRecord = z.infer<typeof memoryEntryRecord>

/**
 * The agent-memory domain spec: one `entries` table keyed by
 * {@link MemoryEntryId}. The store opens this through `ctx.storageDomain`;
 * the spec object is the single source of the domain's identity, version,
 * and schema.
 */
export const agentMemoryDomainSpec = defineDomain({
  name: 'agent_memory',
  version: 1,
  tables: { entries: domainTable<MemoryEntryId, MemoryEntryRecord>(memoryEntryRecord) },
})
