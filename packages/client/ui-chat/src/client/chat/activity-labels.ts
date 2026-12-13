/** Locale lookups for the activity pill and timeline rows. */
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ChatKey } from '../locale.ts'
import type { ActivityGroup, ActivityItem, ActivityKind, ActivityStatus } from './activity-groups.ts'
import type { VerificationResult, VerificationState } from './verification.ts'

type Translate = ChatViewSlotProps['t']

/** What the live pill is doing: an activity kind, or a terminal command that runs tests. */
export type LiveKind = ActivityKind | 'test'

const TEST_COMMAND = /\b(?:vitest|jest|pytest|mocha|playwright test|(?:npm|pnpm|yarn|bun)(?: run)? t(?:est)?|(?:cargo|go|dotnet) test)\b/i

const VERIFICATION_KEYS = {
  passed: 'activity.verification.passed',
  failed: 'activity.verification.failed',
  unverified: 'activity.verification.unverified',
} as const satisfies Record<Exclude<VerificationState, 'none'>, ChatKey>

const LIVE_KEYS = {
  test: 'activity.live.test',
  read: 'activity.live.read',
  search: 'activity.live.search',
  web: 'activity.live.web',
  edit: 'activity.live.edit',
  create: 'activity.live.create',
  command: 'activity.live.command',
  subagent: 'activity.live.subagent',
  browser: 'activity.live.browser',
  memory: 'activity.live.memory',
  plan: 'activity.live.plan',
  ask: 'activity.live.ask',
  schedule: 'activity.live.schedule',
  context: 'activity.live.context',
  retry: 'activity.live.retry',
  tool: 'activity.live.tool',
  reasoning: 'activity.live.reasoning',
  other: 'activity.live.other',
} as const satisfies Record<LiveKind, ChatKey>

const SUMMARY_KEYS = {
  read: ['activity.summary.read.one', 'activity.summary.read.other'],
  search: ['activity.summary.search.one', 'activity.summary.search.other'],
  web: ['activity.summary.web.one', 'activity.summary.web.other'],
  edit: ['activity.summary.edit.one', 'activity.summary.edit.other'],
  create: ['activity.summary.create.one', 'activity.summary.create.other'],
  command: ['activity.summary.command.one', 'activity.summary.command.other'],
  subagent: ['activity.summary.subagent.one', 'activity.summary.subagent.other'],
  tool: ['activity.summary.tool.one', 'activity.summary.tool.other'],
  browser: ['activity.summary.browser.one', 'activity.summary.browser.other'],
  memory: ['activity.summary.memory.one', 'activity.summary.memory.other'],
  plan: ['activity.summary.plan.one', 'activity.summary.plan.other'],
  ask: ['activity.summary.ask.one', 'activity.summary.ask.other'],
  schedule: ['activity.summary.schedule.one', 'activity.summary.schedule.other'],
  context: ['activity.summary.context.one', 'activity.summary.context.other'],
  retry: ['activity.summary.retry.one', 'activity.summary.retry.other'],
  reasoning: ['activity.summary.reasoning.one', 'activity.summary.reasoning.other'],
  other: ['activity.summary.other.one', 'activity.summary.other.other'],
} as const satisfies Record<ActivityKind, readonly [ChatKey, ChatKey]>

const STATE_KEYS = {
  running: 'activity.state.running',
  ok: 'activity.state.ok',
  error: 'activity.state.error',
  pending: 'activity.state.pending',
} as const satisfies Record<ActivityStatus, ChatKey>

/**
 * Count phrase for one kind, e.g. `read 6 files`.
 * @param t - chat locale seat.
 * @param kind - activity kind.
 * @param count - number of files or calls.
 * @returns the localized phrase.
 */
export function summaryText(t: Translate, kind: ActivityKind, count: number): string {
  return t(SUMMARY_KEYS[kind][count === 1 ? 0 : 1], { count })
}

/**
 * The closed-Turn verification phrase.
 * @param t - chat locale seat.
 * @param state - the Turn's verification state or structured verification assessment.
 * @returns one phrase, or none when the Turn changed no file and ran no check.
 */
export function verificationText(t: Translate, state: VerificationState | VerificationResult): string[] {
  const result = typeof state === 'string'
    ? { state, invalidatedBySubsequentEdit: false }
    : state
  if (result.state === 'none') return []
  if (result.state === 'unverified') {
    return [t(result.invalidatedBySubsequentEdit ? 'activity.verification.stale' : 'activity.verification.unverified')]
  }
  return [t(VERIFICATION_KEYS[result.state])]
}

/**
 * Present-tense name of the action being worked on, e.g. `Editing…`, without its target.
 * @param t - chat locale seat.
 * @param item - the current item, or undefined before any action.
 * @returns the live line.
 */
export function liveText(t: Translate, item: ActivityItem | undefined): string {
  return `${t(LIVE_KEYS[liveKindOf(item)])}…`
}

/**
 * The action the live pill names for an item.
 * @param item - the current item, or undefined before any action.
 * @returns the item's kind, `test` for a terminal command that runs a test suite, `reasoning` before any action.
 */
export function liveKindOf(item: ActivityItem | undefined): LiveKind {
  if (item === undefined) return 'reasoning'
  return item.kind === 'command' && item.target !== undefined && TEST_COMMAND.test(item.target) ? 'test' : item.kind
}

/**
 * Row title of one group.
 * @param t - chat locale seat.
 * @param group - activity group.
 * @returns the phase or kind title.
 */
export function groupTitle(t: Translate, group: ActivityGroup): string {
  switch (group.phase) {
    case 'explore': return t('activity.phase.explore')
    case 'change': return t('activity.phase.change')
    case 'verify': return t('activity.phase.verify')
    default: break
  }
  switch (group.kind) {
    case 'command': return t('activity.phase.run')
    case 'subagent': return t('activity.phase.delegate')
    case 'reasoning': return t('activity.phase.thinking')
    case 'memory': return t('activity.phase.memory')
    case 'plan': return t('activity.phase.plan')
    case 'ask': return t('activity.phase.ask')
    case 'schedule': return t('activity.phase.schedule')
    case 'context': return t('activity.phase.context')
    case 'retry': return t('activity.phase.retry')
    case 'tool': return group.tool === undefined ? t('activity.phase.tool') : humanizeTool(group.tool)
    default: return t('activity.phase.other')
  }
}

/**
 * Readable name for a tool identifier, e.g. `list_agents` becomes `List agents`.
 * @param name - wire tool name.
 * @returns the humanized name.
 */
export function humanizeTool(name: string): string {
  const words = name.replace(/[_\-.]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * Accessible state name for a group or pill.
 * @param t - chat locale seat.
 * @param status - lifecycle state.
 * @returns the localized state.
 */
export function stateText(t: Translate, status: ActivityStatus): string {
  return t(STATE_KEYS[status])
}

/**
 * Last path segment, so file chips stay short.
 * @param path - file path or URL.
 * @returns the base name.
 */
export function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  return trimmed.split(/[\\/]/).pop() || trimmed
}

/**
 * Words for the files terminal commands changed.
 * @param t - copy resolver of the Chat namespace.
 * @param count - distinct changed files.
 * @returns the localized phrase.
 */
export function shellChangesText(t: ChatViewSlotProps['t'], count: number): string {
  return t(count === 1 ? 'activity.summary.shellChanges.one' : 'activity.summary.shellChanges.other', { count })
}
