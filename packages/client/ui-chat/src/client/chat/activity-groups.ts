/**
 * Pure grouping of one Turn's process nodes into phase groups for the activity
 * timeline. Nothing here reads React or the Chat store: callers hand in
 * structural node views and receive items, merged groups and summary counts.
 */
import { TURN_PROCESS_INDEPENDENT_KINDS, isNarrationStep, isSubagentDelegationTool } from '../contract/turn-process.ts'

/** What one process node did, at the granularity the timeline merges on. */
export type ActivityKind =
  | 'read' | 'search' | 'web' | 'browser' | 'edit' | 'create' | 'command' | 'subagent'
  | 'memory' | 'plan' | 'ask' | 'schedule' | 'tool' | 'reasoning' | 'context' | 'retry' | 'other'

/** Coarse intent of a group; `verify` is a command that checks the work. */
export type ActivityPhase = 'explore' | 'change' | 'verify' | 'other'

/** Lifecycle of one item; `pending` is reserved for calls waiting on an approval. */
export type ActivityStatus = 'running' | 'ok' | 'error' | 'pending'

/** Minimal structural view of a Chat node, so the module stays free of renderer types. */
export interface ActivityNodeLike {
  readonly key: string
  readonly kind: string
  readonly anchorSeq?: number
  /** Set when the producer keeps this node out of the Turn's process fold. */
  readonly processIndependent?: boolean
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
  /** Tool name, kept so unclassified tools merge by what they are. */
  readonly tool?: string
  /** First non-empty line of reasoning or message text. */
  readonly text?: string
  /** Wall time from tool call to tool result; absent while running or when the call left the loaded window. */
  readonly durationMs?: number
  /** Epoch ms of the tool call; present with {@link ActivityItem.durationMs}. */
  readonly startMs?: number
  /** First line of a failed call's output, so a failure can say what went wrong. */
  readonly errorText?: string
  /** Files a terminal command changed, as its result lists them, and how many more it only counted. */
  readonly shellChanges?: { readonly paths: readonly string[]; readonly omitted: number }
  /** True for a step that speaks without reasoning: its text is a message to the reader, not a thought. */
  readonly narration?: boolean
}

/** Consecutive items of one kind and phase, rendered as one timeline row. */
export interface ActivityGroup {
  /** Key of the first member node; stable while later nodes append. */
  readonly id: string
  readonly phase: ActivityPhase
  readonly kind: ActivityKind
  /** Shared tool name of a generic `tool` group. */
  readonly tool?: string
  readonly items: readonly ActivityItem[]
  /** Distinct targets for file kinds (read/edit/create), otherwise the item count. */
  readonly count: number
  readonly status: ActivityStatus
  readonly linesAdded: number
  readonly linesRemoved: number
  /** Sum of the members' known durations; absent when none is known. */
  readonly durationMs?: number
  /** Earliest known member start, epoch ms. */
  readonly startMs?: number
}

/** One count in the pill summary, in display order. */
export interface ActivitySummaryPart {
  readonly kind: ActivityKind
  readonly count: number
}

const VERIFY_COMMAND = /\b(test|tests|vitest|jest|mocha|pytest|tsc|typecheck|lint|eslint|check|build|clippy|vet)\b/i
const FILE_KINDS: ReadonlySet<ActivityKind> = new Set(['read', 'edit', 'create'])
const PART_ORDER: readonly ActivityKind[] = [
  'read', 'search', 'web', 'browser', 'edit', 'create', 'command', 'subagent',
  'memory', 'plan', 'ask', 'schedule', 'tool',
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
  todo_write: 'plan',
  ask_user_question: 'ask',
}

/** Tool families named by prefix, so new tools of a family classify without a table entry. */
const TOOL_PREFIXES: readonly (readonly [string, ActivityKind])[] = [
  ['browser_', 'browser'], ['memory_', 'memory'], ['schedule_', 'schedule'],
]

function toolKind(name: string): ActivityKind {
  if (isSubagentDelegationTool(name)) return 'subagent'
  return TOOL_KINDS[name] ?? TOOL_PREFIXES.find(([prefix]) => name.startsWith(prefix))?.[1] ?? 'tool'
}

const TARGET_KEYS: Readonly<Record<ActivityKind, readonly string[]>> = {
  read: ['path', 'file_path', 'url'],
  search: ['query', 'pattern', 'url'],
  web: ['url', 'query'],
  browser: ['url', 'selector', 'text'],
  memory: ['query', 'key'],
  plan: [],
  ask: ['question'],
  schedule: ['name', 'description'],
  edit: ['path', 'file_path'],
  create: ['path', 'file_path'],
  command: ['command', 'description'],
  subagent: ['description', 'name', 'prompt'],
  tool: [],
  reasoning: [],
  context: [],
  retry: [],
  other: [],
}

interface ToolRootLike {
  readonly name?: string
  readonly argsRaw?: string
  readonly kind?: string
  readonly isError?: boolean
  readonly call?: { readonly name: string; readonly argsRaw: string } | null
  readonly meta?: unknown
  readonly time?: number
  readonly callTime?: number | null
  readonly content?: readonly BlockLike[]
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

function shellChangesOf(meta: unknown): ActivityItem['shellChanges'] {
  const saved = record(record(meta)?.changedFiles)
  if (!Array.isArray(saved?.files)) return undefined
  const paths = saved.files.flatMap((file) => {
    const path = record(file)?.path
    return typeof path === 'string' ? [path] : []
  })
  return paths.length === 0 ? undefined : { paths, omitted: typeof saved.omitted === 'number' ? saved.omitted : 0 }
}

/**
 * Count the distinct files the terminal commands among some items changed.
 * A folded summary states it, so an overwrite is not hidden behind the fold.
 * @param items - items the summary stands for.
 * @returns listed distinct paths plus the ones each result only counted.
 */
export function countShellChanges(items: readonly ActivityItem[]): number {
  const paths = new Set<string>()
  let omitted = 0
  for (const item of items) {
    for (const path of item.shellChanges?.paths ?? []) paths.add(path)
    omitted += item.shellChanges?.omitted ?? 0
  }
  return paths.size + omitted
}

/**
 * Whether a turn that ended did so by finishing its work.
 * @param endKind - the turn's end reason, absent while it has no end marker.
 * @returns false for a turn that errored, was stopped, was blocked or crashed.
 */
export function turnFinished(endKind: string | undefined): boolean {
  return endKind === undefined || endKind === 'completed' || endKind === 'max-tokens'
}

/**
 * First non-empty line of a tool result's text blocks.
 * @param content - the result's content blocks.
 * @returns the line, or undefined when no block carries text.
 */
function errorTextOf(content: readonly BlockLike[] | undefined): string | undefined {
  for (const block of content ?? []) {
    if (typeof block.text !== 'string') continue
    const line = firstLine(block.text)
    if (line !== '') return line
  }
  return undefined
}

const SHELL_EXIT_CODE_RE = /(?:^|\r?\n)\[exit code: (\d+)\]\s*$/
const SHELL_SIGNAL_RE = /(?:^|\r?\n)\[killed by signal: ([^\]\r\n]+)\]\s*$/
const SHELL_TIMEOUT_RE = /\[timed out after (\d+)ms\]/

function hasShellFailure(content: ToolRootLike['content']): boolean {
  if (content === undefined) return false
  const text = content
    .map(block => block.text ?? '')
    .filter(piece => piece.length > 0)
    .join('\n')
  if (text === '') return false
  const exitMatch = SHELL_EXIT_CODE_RE.exec(text)
  if (exitMatch !== null && Number(exitMatch[1]) !== 0) return true
  return SHELL_SIGNAL_RE.test(text) || SHELL_TIMEOUT_RE.test(text)
}

function toolItem(key: string, root: ToolRootLike): ActivityItem {
  const settled = root.kind === 'tool-result'
  const name = root.name ?? root.call?.name ?? ''
  const argsRaw = root.argsRaw ?? root.call?.argsRaw ?? ''
  const kind = toolKind(name)
  const target = targetOf(kind, argsRaw)
  const shellFailed = settled && root.isError !== true && kind === 'command' && hasShellFailure(root.content)
  const failed = settled && (root.isError === true || shellFailed)
  const delta = settled && !failed ? deltaOf(root.meta) : { added: 0, removed: 0 }
  const errorText = failed ? errorTextOf(root.content) : undefined
  // A failed command still changed what it changed.
  const shellChanges = settled ? shellChangesOf(root.meta) : undefined
  return {
    key,
    kind,
    status: !settled ? 'running' : failed ? 'error' : 'ok',
    ...(target === undefined ? {} : { target }),
    ...(kind === 'tool' && name !== '' ? { tool: name } : {}),
    ...(errorText === undefined ? {} : { errorText }),
    ...(shellChanges === undefined ? {} : { shellChanges }),
    linesAdded: delta.added,
    linesRemoved: delta.removed,
    ...(settled && root.time !== undefined && typeof root.callTime === 'number'
      ? { durationMs: Math.max(0, root.time - root.callTime), startMs: root.callTime }
      : {}),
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
  const text = reasoning !== '' ? reasoning : message
  return {
    key,
    kind: 'reasoning',
    status: record(data)?.status === 'running' ? 'running' : 'ok',
    linesAdded: 0,
    linesRemoved: 0,
    ...(text === '' ? {} : { text }),
    ...(reasoning === '' && message !== '' ? { narration: true } : {}),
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
  const kind: ActivityKind = node.kind === 'context' ? 'context' : node.kind === 'model-retry' ? 'retry' : 'other'
  return { key: node.key, kind, status: 'ok', linesAdded: 0, linesRemoved: 0 }
}

/** Process bounds of one Turn. */
export interface ProcessRange {
  /** First anchor of the range (inclusive). */
  readonly startSeq: number
  /** Answer anchor (exclusive), or null while the Turn runs. */
  readonly endSeq: number | null
  /** While running: the step that may still become the answer and stays outside the process. */
  readonly keepKey?: string | undefined
}

/**
 * Decide whether a node belongs to its Turn's process range.
 * @param node - candidate node.
 * @param range - process bounds from the Turn-process spec.
 * @returns whether the node is process evidence rather than prompt, answer or tail.
 */
export function isProcessMember(node: ActivityNodeLike, range: ProcessRange): boolean {
  if (TURN_PROCESS_INDEPENDENT_KINDS.has(node.kind) || node.processIndependent === true || node.anchorSeq === undefined) return false
  // The follow-up offer renders as its own card, so its tool row never joins a process pill.
  if (node.kind === 'tool-call' && (record(node.data)?.root as ToolRootLike | undefined)?.name === 'propose_next_actions') return false
  if (node.anchorSeq < range.startSeq) return false
  if (range.endSeq !== null && node.anchorSeq >= range.endSeq) return false
  // Narration steps that speak to the reader stay visible in the chat both while running and once settled;
  // only pure reasoning steps and tool calls fold under the discrete pill.
  return node.key !== range.keepKey && node.kind !== 'model-retry' && !isNarrationStep(node)
}

/**
 * Find the step of a running Turn that may still turn out to be the answer:
 * the latest assistant step, as long as it has not called a tool.
 * @param nodes - every node of the Turn, in order.
 * @returns that step's key, or undefined when the latest step is process.
 */
export function liveAnswerKey(nodes: readonly ActivityNodeLike[]): string | undefined {
  const last = nodes.findLast(node => node.kind === 'assistant-step')
  const blocks = record(last?.data)?.blocks
  if (last === undefined || (Array.isArray(blocks) && (blocks as BlockLike[]).some(block => block.kind === 'tool-call'))) {
    return undefined
  }
  return last.key
}

/**
 * Phase of one item.
 * @param item - classified item.
 * @returns explore for reads and searches, change for edits, verify for checking commands.
 */
export function phaseOf(item: ActivityItem): ActivityPhase {
  switch (item.kind) {
    case 'read': case 'search': case 'web': case 'browser': return 'explore'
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

function toGroup(lead: ActivityItem, items: readonly ActivityItem[]): ActivityGroup {
  const known = items.flatMap(item => item.durationMs === undefined ? [] : [item.durationMs])
  const starts = items.flatMap(item => item.startMs === undefined ? [] : [item.startMs])
  return {
    id: items[0]?.key ?? lead.key,
    phase: phaseOf(lead),
    kind: lead.kind,
    ...(lead.tool === undefined ? {} : { tool: lead.tool }),
    items,
    count: countItems(lead.kind, items.filter(item => item.kind === lead.kind)),
    status: groupStatus(items),
    linesAdded: items.reduce((sum, item) => sum + item.linesAdded, 0),
    linesRemoved: items.reduce((sum, item) => sum + item.linesRemoved, 0),
    ...(known.length === 0 ? {} : { durationMs: known.reduce((sum, ms) => sum + ms, 0) }),
    ...(starts.length === 0 ? {} : { startMs: Math.min(...starts) }),
  }
}

function isLead(item: ActivityItem): boolean {
  return item.kind !== 'context'
}

/**
 * Merge consecutive items of the same kind, phase and (for generic tools) tool name.
 * Context injections are not an action of their own: they ride with the group before
 * them (or after, when the Turn opens with one), so they never become a row of noise.
 * @param items - items in chronological order.
 * @returns groups in chronological order.
 */
export function groupActivity(items: readonly ActivityItem[]): ActivityGroup[] {
  const groups: ActivityGroup[] = []
  let run: ActivityItem[] = []
  const flush = () => {
    const lead = run.find(isLead) ?? run[0]
    if (lead !== undefined) groups.push(toGroup(lead, run))
    run = []
  }
  for (const item of items) {
    const head = run.find(isLead)
    if (isLead(item) && head !== undefined
      && (head.kind !== item.kind || phaseOf(head) !== phaseOf(item) || head.tool !== item.tool)) flush()
    run.push(item)
  }
  flush()
  return groups
}

/** What an item counts as in a summary: a refused or failed file change edited nothing, so it is only a call. */
function summaryKind(item: ActivityItem): ActivityKind {
  return item.status === 'error' && (item.kind === 'edit' || item.kind === 'create') ? 'tool' : item.kind
}

/**
 * Count what the Turn did, in a fixed display order, ignoring reasoning and context.
 * @param items - every item of the Turn.
 * @returns one part per kind that occurred.
 */
export function summarizeActivity(items: readonly ActivityItem[]): ActivitySummaryPart[] {
  const parts: ActivitySummaryPart[] = []
  for (const kind of PART_ORDER) {
    const matching = items.filter(item => summaryKind(item) === kind)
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
    ?? items.findLast(item => item.kind !== 'reasoning')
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
  /** How many visible groups were opened after this one; 0 is the newest. Reasoning groups never count. */
  readonly recency: number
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
  const shown = groups.filter(group => group.kind !== 'reasoning' && group.kind !== 'context')
  for (const group of groups) {
    const keys = group.items.map(item => item.key)
    const position = shown.indexOf(group)
    const recency = position < 0 ? 0 : shown.length - 1 - position
    keys.forEach((key, index) => {
      membership.set(key, { groupId: group.id, first: index === 0, recency, keys })
    })
  }
  return membership
}

/** Net line change of one file across a Turn's successful edits and writes. */
export interface FileChange {
  readonly path: string
  readonly linesAdded: number
  readonly linesRemoved: number
  /** True when the Turn created the file through a write call. */
  readonly created: boolean
}

/**
 * Total a Turn's successful file mutations per path, in first-touched order.
 * @param groups - Turn groups in chronological order.
 * @returns one entry per mutated path; failed calls and untargeted items are skipped.
 */
export function summarizeChanges(groups: readonly ActivityGroup[]): FileChange[] {
  const byPath = new Map<string, { added: number; removed: number; created: boolean }>()
  for (const item of groups.flatMap(group => group.items)) {
    if ((item.kind !== 'edit' && item.kind !== 'create') || item.status !== 'ok' || item.target === undefined) continue
    const total = byPath.get(item.target) ?? { added: 0, removed: 0, created: false }
    byPath.set(item.target, {
      added: total.added + item.linesAdded,
      removed: total.removed + item.linesRemoved,
      created: total.created || item.kind === 'create',
    })
  }
  return [...byPath].map(([path, total]) => ({
    path, linesAdded: total.added, linesRemoved: total.removed, created: total.created,
  }))
}
