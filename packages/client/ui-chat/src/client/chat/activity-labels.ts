/** Locale lookups for the activity pill and timeline rows. */
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ChatKey } from '../locale.ts'
import type { ActivityGroup, ActivityItem, ActivityKind, ActivityStatus } from './activity-groups.ts'

type Translate = ChatViewSlotProps['t']

const LIVE_KEYS = {
  read: 'activity.live.read',
  search: 'activity.live.search',
  web: 'activity.live.web',
  edit: 'activity.live.edit',
  create: 'activity.live.create',
  command: 'activity.live.command',
  subagent: 'activity.live.subagent',
  tool: 'activity.live.tool',
  message: 'activity.live.message',
  reasoning: 'activity.live.reasoning',
  other: 'activity.live.other',
} as const satisfies Record<ActivityKind, ChatKey>

const SUMMARY_KEYS = {
  read: ['activity.summary.read.one', 'activity.summary.read.other'],
  search: ['activity.summary.search.one', 'activity.summary.search.other'],
  web: ['activity.summary.web.one', 'activity.summary.web.other'],
  edit: ['activity.summary.edit.one', 'activity.summary.edit.other'],
  create: ['activity.summary.create.one', 'activity.summary.create.other'],
  command: ['activity.summary.command.one', 'activity.summary.command.other'],
  subagent: ['activity.summary.subagent.one', 'activity.summary.subagent.other'],
  tool: ['activity.summary.tool.one', 'activity.summary.tool.other'],
  message: ['activity.summary.message.one', 'activity.summary.message.other'],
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
 * Present-tense description of the item being worked on, e.g. `Editing App.tsx…`.
 * @param t - chat locale seat.
 * @param item - the current item, or undefined before any action.
 * @returns the live line.
 */
export function liveText(t: Translate, item: ActivityItem | undefined): string {
  const kind = item?.kind ?? 'reasoning'
  const target = item?.target === undefined ? '' : ` ${shortTarget(item.kind, item.target)}`
  return `${t(LIVE_KEYS[kind])}${target}…`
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
    case 'message': return t('activity.phase.message')
    default: return t('activity.phase.other')
  }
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

function shortTarget(kind: ActivityKind, target: string): string {
  return kind === 'read' || kind === 'edit' || kind === 'create' ? baseName(target) : target
}
