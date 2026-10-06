/**
 * Pure grouping of one Turn's process nodes into phase groups for the activity
 * timeline. Nothing here reads React or the Chat store: callers hand in
 * structural node views and receive items, merged groups and summary counts.
 */
import { TURN_PROCESS_INDEPENDENT_KINDS, isSubagentDelegationTool } from '../contract/turn-process.ts'

/** What one process node did, at the granularity the timeline merges on. */
export type ActivityKind =
  | 'read' | 'search' | 'web' | 'edit' | 'create' | 'command' | 'subagent' | 'tool'
  | 'reasoning' | 'message' | 'other'

/** Coarse intent of a group; `verify` is a command that checks the work. */
export type ActivityPhase = 'explore' | 'change' | 'verify' | 'other'

/** Lifecycle of one item; `pending` is reserved for calls waiting on an approval. */
export type ActivityStatus = 'running' | 'ok' | 'error' | 'pending'

/** Minimal structural view of a Chat node, so the module stays free of renderer types. */
export interface ActivityNodeLike {
  readonly key: string
  readonly kind: string
  readonly anchorSeq?: number
  readonly data: unknown
}

/** One process node classified for the timeline. */
export interface ActivityItem {
  readonly key: string
  readonly kind: ActivityKind
  readonly status: ActivityStatus
  /** File path, URL, query or command line the item acted on. */
  readonly target?: string
  readonly linesAdded: number
  readonly linesRemoved: number
  /** First non-empty line of reasoning or message text. */
  readonly text?: string
}

/** Consecutive items of one kind and phase, rendered as one timeline row. */
export interface ActivityGroup {
  /** Key of the first member node; stable while later nodes append. */
  readonly id: string
  readonly phase: ActivityPhase
  readonly kind: ActivityKind
  readonly items: readonly ActivityItem[]
  /** Distinct targets for file kinds (read/edit/create), otherwise the item count. */
  readonly count: number
  readonly status: ActivityStatus
  readonly linesAdded: number
  readonly linesRemoved: number
}

/** One count in the pill summary, in display order. */
export interface ActivitySummaryPart {
  readonly kind: ActivityKind
  readonly count: number
}

const VERIFY_COMMAND = /\b(test|tests|vitest|jest|mocha|pytest|tsc|typecheck|lint|eslint|check|build|clippy|vet)\b/i
const FILE_KINDS: ReadonlySet<ActivityKind> = new Set(['read', 'edit', 'create'])
const SUMMARY_ORDER: readonly ActivityKind[] = [
  'read', 'search', 'web', 'edit', 'create', 'command', 'subagent', 'tool',
]

const TOOL_KINDS: Readonly<Record<string, ActivityKind>> = {
  read: 'read',
  read_image: 'read',
  cordis_package_inspect: 'read',
  cordis_runtime_inspect: 'read',
  grep: 'search',
  glob: 'search',
  web_search: 'search',
  web_fetch: 'web',
  edit: 'edit',
  write: 'create',
  bash: 'command',
  pwsh: 'command',
  run_code: 'command',
}

const TARGET_KEYS: Readonly<Record<ActivityKind, readonly string[]>> = {
  read: ['path', 'file_path', 'url'],
  search: ['query', 'pattern', 'url'],
  web: ['url', 'query'],
  edit: ['path', 'file_path'],
  create: ['path', 'file_path'],
  command: ['command', 'description'],
  subagent: ['description', 'name', 'prompt'],
  tool: [],
  reasoning: [],
  message: [],
  other: [],
}

interface ToolRootLike {
  readonly name?: string
  readonly argsRaw?: string
  readonly kind?: string
  readonly isError?: boolean
  readonly call?: { readonly name: string; readonly argsRaw: string } | null
  readonly meta?: unknown
}

interface BlockLike {
  readonly kind?: string
  readonly text?: string
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function firstLine(text: string): string {
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed !== '') return trimmed
  }
  return ''
}

function targetOf(kind: ActivityKind, argsRaw: string): string | undefined {
  let args: Record<string, unknown> | undefined
  try {
    args = record(JSON.parse(argsRaw))
  } catch {
    return undefined
  }
  if (args === undefined) return undefined
  for (const key of TARGET_KEYS[kind]) {
    const value = args[key]
    if (typeof value === 'string' && value !== '') return firstLine(value)
  }
  return undefined
}

function deltaOf(meta: unknown): { added: number; removed: number } {
  const deltas = record(meta)?.fileDeltas
  let added = 0
  let removed = 0
  if (!Array.isArray(deltas)) return { added, removed }
  for (const value of deltas) {
    const row = record(value)
    if (typeof row?.linesAdded === 'number') added += row.linesAdded
    if (typeof row?.linesRemoved === 'number') removed += row.linesRemoved
  }
  return { added, removed }
}

function toolItem(key: string, root: ToolRootLike): ActivityItem {
  const settled = root.kind === 'tool-result'
  const name = root.name ?? root.call?.name ?? ''
  const argsRaw = root.argsRaw ?? root.call?.argsRaw ?? ''
  const kind: ActivityKind = isSubagentDelegationTool(name) ? 'subagent' : TOOL_KINDS[name] ?? 'tool'
  const target = targetOf(kind, argsRaw)
  const delta = settled && root.isError !== true ? deltaOf(root.meta) : { added: 0, removed: 0 }
  return {
    key,
    kind,
    status: !settled ? 'running' : root.isError === true ? 'error' : 'ok',
    ...(target === undefined ? {} : { target }),
    linesAdded: delta.added,
    linesRemoved: delta.removed,
  }
}

function assistantItem(key: string, data: unknown): ActivityItem {
  const blocks = record(data)?.blocks
  let reasoning = ''
  let message = ''
  if (Array.isArray(blocks)) {
    for (const block of blocks as BlockLike[]) {
      if (typeof block.text !== 'string') continue
      if (block.kind === 'reasoning' && reasoning === '') reasoning = firstLine(block.text)
      if (block.kind === 'text' && message === '') message = firstLine(block.text)
    }
  }
  const text = message !== '' ? message : reasoning
  return {
    key,
    kind: message !== '' ? 'message' : 'reasoning',
    status: record(data)?.status === 'running' ? 'running' : 'ok',
    linesAdded: 0,
    linesRemoved: 0,
    ...(text === '' ? {} : { text }),
  }
}

/**
 * Classify one Chat node as a timeline item.
 * @param node - structural view of the node.
 * @returns the item; unknown node kinds fall back to `other`.
 */
export function activityItemFromNode(node: ActivityNodeLike): ActivityItem {
  if (node.kind === 'tool-call') {
    const root = record(node.data)?.root as ToolRootLike | undefined
    if (root !== undefined) return toolItem(node.key, root)
  }
  if (node.kind === 'assistant-step') return assistantItem(node.key, node.data)
  return { key: node.key, kind: 'other', status: 'ok', linesAdded: 0, linesRemoved: 0 }
}

/**
 * Decide whether a node belongs to its Turn's process range.
 * @param node - candidate node.
 * @param range - process bounds from the Turn-process spec.
 * @param range.startSeq - first anchor of the range (inclusive).
 * @param range.endSeq - answer anchor (exclusive), or null while the Turn runs.
 * @returns whether the node is process evidence rather than prompt, answer or tail.
 */
export function isProcessMember(
  node: ActivityNodeLike,
  range: { readonly startSeq: number; readonly endSeq: number | null },
): boolean {
  if (TURN_PROCESS_INDEPENDENT_KINDS.has(node.kind) || node.anchorSeq === undefined) return false
  if (node.anchorSeq < range.startSeq) return false
  return range.endSeq === null ? node.kind === 'tool-call' : node.anchorSeq < range.endSeq
}

/**
 * Phase of one item.
 * @param item - classified item.
 * @returns explore for reads and searches, change for edits, verify for checking commands.
 */
export function phaseOf(item: ActivityItem): ActivityPhase {
  switch (item.kind) {
    case 'read': case 'search': case 'web': return 'explore'
    case 'edit': case 'create': return 'change'
    case 'command': return item.target !== undefined && VERIFY_COMMAND.test(item.target) ? 'verify' : 'other'
    default: return 'other'
  }
}

function groupStatus(items: readonly ActivityItem[]): ActivityStatus {
  if (items.some(item => item.status === 'error')) return 'error'
  if (items.some(item => item.status === 'pending')) return 'pending'
  return items.some(item => item.status === 'running') ? 'running' : 'ok'
}

/**
 * Number of units a set of items represents: distinct files for file kinds.
 * @param kind - kind shared by the items.
 * @param items - items to count.
 * @returns file count or item count.
 */
export function countItems(kind: ActivityKind, items: readonly ActivityItem[]): number {
  if (!FILE_KINDS.has(kind)) return items.length
  const targets = new Set<string>()
  let untargeted = 0
  for (const item of items) {
    if (item.target === undefined) untargeted += 1
    else targets.add(item.target)
  }
  return targets.size + untargeted
}

function toGroup(first: ActivityItem, items: readonly ActivityItem[]): ActivityGroup {
  return {
    id: first.key,
    phase: phaseOf(first),
    kind: first.kind,
    items,
    count: countItems(first.kind, items),
    status: groupStatus(items),
    linesAdded: items.reduce((sum, item) => sum + item.linesAdded, 0),
    linesRemoved: items.reduce((sum, item) => sum + item.linesRemoved, 0),
  }
}

/**
 * Merge consecutive items of the same kind and phase.
 * @param items - items in chronological order.
 * @returns groups in chronological order.
 */
export function groupActivity(items: readonly ActivityItem[]): ActivityGroup[] {
  const groups: ActivityGroup[] = []
  let run: ActivityItem[] = []
  for (const item of items) {
    const head = run[0]
    if (head !== undefined && (head.kind !== item.kind || phaseOf(head) !== phaseOf(item))) {
      groups.push(toGroup(head, run))
      run = []
    }
    run.push(item)
  }
  const last = run[0]
  if (last !== undefined) groups.push(toGroup(last, run))
  return groups
}

/**
 * Count what the Turn did, in a fixed display order, ignoring reasoning and messages.
 * @param items - every item of the Turn.
 * @returns one part per kind that occurred.
 */
export function summarizeActivity(items: readonly ActivityItem[]): ActivitySummaryPart[] {
  const parts: ActivitySummaryPart[] = []
  for (const kind of SUMMARY_ORDER) {
    const matching = items.filter(item => item.kind === kind)
    if (matching.length > 0) parts.push({ kind, count: countItems(kind, matching) })
  }
  return parts
}

/**
 * Find the item the live pill should describe.
 * @param items - items in chronological order.
 * @returns the latest running item, else the last tool-like item, else undefined.
 */
export function currentActivity(items: readonly ActivityItem[]): ActivityItem | undefined {
  return items.findLast(item => item.status === 'running' || item.status === 'pending')
    ?? items.findLast(item => item.kind !== 'reasoning' && item.kind !== 'message')
}

/**
 * Detect states that need the reader's attention.
 * @param items - every item of the Turn.
 * @returns whether any item failed or waits for approval.
 */
export function activityAttention(items: readonly ActivityItem[]): { error: boolean; pending: boolean } {
  return {
    error: items.some(item => item.status === 'error'),
    pending: items.some(item => item.status === 'pending'),
  }
}

/** Where one process node sits in its group. */
export interface GroupSeat {
  readonly groupId: string
  readonly first: boolean
  /** Every member key of the group, in order. */
  readonly keys: readonly string[]
}

/**
 * Map each member key to its group, so a node can find the row that owns it.
 * @param groups - groups of one Turn.
 * @returns the group seat by node key.
 */
export function groupMembership(groups: readonly ActivityGroup[]): Map<string, GroupSeat> {
  const membership = new Map<string, GroupSeat>()
  for (const group of groups) {
    const keys = group.items.map(item => item.key)
    keys.forEach((key, index) => {
      membership.set(key, { groupId: group.id, first: index === 0, keys })
    })
  }
  return membership
}
