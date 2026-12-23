import { describe, expect, it } from 'vitest'
import {
  activityAttention, activityItemFromNode, countShellChanges, currentActivity, groupActivity, groupMembership,
  isProcessMember, liveAnswerKey, phaseOf, summarizeActivity, turnFinished, type ActivityNodeLike,
} from '../src/client/chat/activity-groups.ts'
import { isNarrationStep } from '../src/client/contract/turn-process.ts'

let counter = 0

function tool(name: string, args: Record<string, unknown>, extra: Record<string, unknown> = {}): ActivityNodeLike {
  counter += 1
  const settled = extra.kind === 'tool-result'
  return {
    key: `tool:${counter}`,
    kind: 'tool-call',
    anchorSeq: counter,
    data: {
      root: settled
        ? { callId: `c${counter}`, call: { name, argsRaw: JSON.stringify(args) }, ...extra }
        : { callId: `c${counter}`, name, argsRaw: JSON.stringify(args), ...extra },
    },
  }
}

const done = { kind: 'tool-result', isError: false }
const items = (nodes: ActivityNodeLike[]) => nodes.map(activityItemFromNode)

describe('activity durations', () => {
  it('sums settled call wall times per group and omits unknown ones', () => {
    const timed = (callTime: number | null, time: number) => ({ ...done, time, callTime })
    const groups = groupActivity(items([
      tool('read', { path: 'a.ts' }, timed(1_000, 1_400)),
      tool('read', { path: 'b.ts' }, timed(2_000, 2_600)),
      tool('edit', { path: 'a.ts' }, timed(null, 3_000)),
      tool('bash', { command: 'pnpm test' }, timed(5_000, 4_000)),
      tool('bash', { command: 'pnpm lint' }),
    ]))
    expect(groups.map(group => group.durationMs)).toEqual([1_000, undefined, 0])
  })
})

describe('activity groups', () => {
  it('merges consecutive calls of the same kind and counts distinct files', () => {
    const groups = groupActivity(items([
      tool('read', { path: 'a.ts' }, done),
      tool('read', { path: 'b.ts' }, done),
      tool('read', { path: 'a.ts' }, done),
      tool('edit', { path: 'a.ts' }, done),
      tool('read', { path: 'c.ts' }, done),
    ]))
    expect(groups.map(group => [group.kind, group.count])).toEqual([['read', 2], ['edit', 1], ['read', 1]])
    expect(groups[0]!.items).toHaveLength(3)
    expect(groups[0]!.id).toBe(groups[0]!.items[0]!.key)
  })

  it('classifies phases', () => {
    const phase = (name: string, args: Record<string, unknown>) =>
      phaseOf(activityItemFromNode(tool(name, args, done)))
    expect(phase('grep', { pattern: 'x' })).toBe('explore')
    expect(phase('read', { path: 'a' })).toBe('explore')
    expect(phase('web_fetch', { url: 'https://x' })).toBe('explore')
    expect(phase('edit', { path: 'a' })).toBe('change')
    expect(phase('write', { path: 'a' })).toBe('change')
    expect(phase('bash', { command: 'pnpm test' })).toBe('verify')
    expect(phase('bash', { command: 'tsc -b' })).toBe('verify')
    expect(phase('bash', { command: 'mkdir out' })).toBe('other')
    expect(phase('todo_write', {})).toBe('other')
  })

  it('splits verifying and plain commands into separate groups', () => {
    const groups = groupActivity(items([
      tool('bash', { command: 'mkdir out' }, done),
      tool('bash', { command: 'pnpm test' }, done),
      tool('bash', { command: 'pnpm lint' }, done),
    ]))
    expect(groups.map(group => [group.phase, group.count])).toEqual([['other', 1], ['verify', 2]])
  })

  it('summarizes in a fixed order and ignores reasoning', () => {
    const nodes = [
      tool('bash', { command: 'ls' }, done),
      tool('read', { path: 'a' }, done),
      tool('write', { path: 'n' }, done),
      tool('edit', { path: 'a' }, done),
      tool('edit', { path: 'b' }, done),
      { key: 'step:1', kind: 'assistant-step', anchorSeq: 99, data: { blocks: [{ kind: 'reasoning', text: 'hmm' }] } },
    ]
    expect(summarizeActivity(items(nodes))).toEqual([
      { kind: 'read', count: 1 },
      { kind: 'edit', count: 2 },
      { kind: 'create', count: 1 },
      { kind: 'command', count: 1 },
    ])
  })

  it('counts a failed file change as a call, not as a changed file', () => {
    const failed = { kind: 'tool-result', isError: true }
    expect(summarizeActivity(items([
      tool('write', { path: 'n' }, failed),
      tool('edit', { path: 'a' }, failed),
      tool('edit', { path: 'a' }, done),
    ]))).toEqual([{ kind: 'edit', count: 1 }, { kind: 'tool', count: 2 }])
  })

  it('sums line deltas of applied edits and drops them on failure', () => {
    const meta = { fileDeltas: [{ path: 'a', linesAdded: 12, linesRemoved: 3 }] }
    const [group] = groupActivity(items([
      tool('edit', { path: 'a' }, { ...done, meta }),
      tool('edit', { path: 'b' }, { kind: 'tool-result', isError: true, meta }),
    ]))
    expect([group!.linesAdded, group!.linesRemoved]).toEqual([12, 3])
  })

  it('detects running, error and approval states', () => {
    const running = items([tool('read', { path: 'a' }, done), tool('edit', { path: 'b' })])
    expect(currentActivity(running)).toMatchObject({ kind: 'edit', target: 'b', status: 'running' })
    expect(groupActivity(running).map(group => group.status)).toEqual(['ok', 'running'])
    expect(activityAttention(running)).toEqual({ error: false, pending: false })

    const failed = items([tool('bash', { command: 'pnpm test' }, { kind: 'tool-result', isError: true })])
    expect(activityAttention(failed)).toEqual({ error: true, pending: false })
    expect(groupActivity(failed)[0]!.status).toBe('error')
    expect(activityAttention([{ ...failed[0]!, status: 'pending' }])).toEqual({ error: false, pending: true })
  })

  it('classifies subagent delegation and unknown tools', () => {
    const [sub, other] = items([tool('subagent', { description: 'dig' }, done), tool('mystery', {}, done)])
    expect(sub).toMatchObject({ kind: 'subagent', target: 'dig' })
    expect(other!.kind).toBe('tool')
  })

  it('turns assistant steps into one Thinking item, preferring the reasoning line', () => {
    const reasoning = activityItemFromNode({
      key: 's', kind: 'assistant-step', data: { blocks: [{ kind: 'reasoning', text: '\nplan it\nmore' }] },
    })
    expect(reasoning).toMatchObject({ kind: 'reasoning', text: 'plan it' })
    const message = activityItemFromNode({
      key: 's', kind: 'assistant-step', data: { status: 'running', blocks: [{ kind: 'text', text: 'Looking' }] },
    })
    expect(message).toMatchObject({ kind: 'reasoning', text: 'Looking', status: 'running' })
  })

  it('names tools by purpose and merges unclassified runs by tool name', () => {
    const kinds = items([
      tool('browser_click', {}, done), tool('memory_list', {}, done), tool('schedule_create', {}, done),
      tool('todo_write', {}, done), tool('ask_user_question', { question: 'ok?' }, done),
    ]).map(item => item.kind)
    expect(kinds).toEqual(['browser', 'memory', 'schedule', 'plan', 'ask'])
    const groups = groupActivity(items([
      tool('list_agents', {}, done), tool('list_agents', {}, done), tool('send_message', {}, done),
    ]))
    expect(groups.map(group => [group.kind, group.tool, group.count])).toEqual([
      ['tool', 'list_agents', 2], ['tool', 'send_message', 1],
    ])
  })

  it('folds context injections into the neighbouring group instead of their own row', () => {
    const context = (key: string): ActivityNodeLike => ({ key, kind: 'context', anchorSeq: 1, data: {} })
    const read = tool('read', { path: 'a' }, done)
    const groups = groupActivity(items([context('c1'), read, context('c2'), tool('edit', { path: 'a' }, done)]))
    expect(groups.map(group => [group.kind, group.items.map(item => item.key).length])).toEqual([['read', 3], ['edit', 1]])
    expect(groups[0]!.id).toBe('c1')
    expect(groups[0]!.count).toBe(1)
    expect(groupActivity(items([context('c1'), context('c2')])).map(group => [group.kind, group.count]))
      .toEqual([['context', 2]])
  })

  it('keeps the step that may still become the answer out of a running Turn', () => {
    const step = (key: string, blocks: unknown[]): ActivityNodeLike => ({
      key, kind: 'assistant-step', anchorSeq: 3, data: { blocks },
    })
    expect(liveAnswerKey([step('a', [{ kind: 'text', text: 'hi' }])])).toBe('a')
    expect(liveAnswerKey([step('a', [{ kind: 'tool-call', callId: '1', name: 'x', argsRaw: '' }])])).toBeUndefined()
    expect(liveAnswerKey([step('a', []), tool('read', {}, done)])).toBe('a')
    expect(liveAnswerKey([])).toBeUndefined()
  })

  it('selects process members by range and exposes group membership', () => {
    const user: ActivityNodeLike = { key: 'u', kind: 'user', anchorSeq: 5, data: {} }
    const call = tool('read', { path: 'a' }, done)
    const closed = { startSeq: 1, endSeq: 1000 }
    expect(isProcessMember(user, closed)).toBe(false)
    expect(isProcessMember(call, closed)).toBe(true)
    expect(isProcessMember(call, { startSeq: 1, endSeq: 0 })).toBe(false)
    const step: ActivityNodeLike = { key: 'a', kind: 'assistant-step', anchorSeq: 7, data: {} }
    expect(isProcessMember(step, closed)).toBe(true)
    expect(isProcessMember(step, { startSeq: 1, endSeq: null })).toBe(true)
    expect(isProcessMember(step, { startSeq: 1, endSeq: null, keepKey: 'a' })).toBe(false)
    expect(isProcessMember(call, { startSeq: 1, endSeq: null, keepKey: 'a' })).toBe(true)

    const second = tool('read', { path: 'b' }, done)
    const membership = groupMembership(groupActivity(items([call, second])))
    expect(membership.get(call.key)).toEqual({ groupId: call.key, first: true, recency: 0, keys: [call.key, second.key] })
    expect(membership.get(second.key)).toEqual({ groupId: call.key, first: false, recency: 0, keys: [call.key, second.key] })
  })
})

describe('the follow-up offer is not process work', () => {
  it('never folds a propose_next_actions tool call into the process, while other calls still fold', () => {
    const running = { startSeq: 1, endSeq: null }
    const offer = tool('propose_next_actions', { question: 'Creo el sketch?' })
    expect(isProcessMember(offer, running)).toBe(false)
    expect(isProcessMember(offer, { startSeq: 1, endSeq: 1000 })).toBe(false)
    expect(isProcessMember(tool('read', { path: 'a' }), running)).toBe(true)
  })
})

describe('narration while the Turn runs', () => {
  const speaks = (text: string, extra: unknown[] = []): ActivityNodeLike => ({
    key: 'say', kind: 'assistant-step', anchorSeq: 7, data: { blocks: [{ kind: 'text', text }, ...extra] },
  })
  const running = { startSeq: 1, endSeq: null }

  it('keeps a step that speaks in the flow, even when it also calls a Tool', () => {
    expect(isNarrationStep(speaks('Reading the config first'))).toBe(true)
    expect(isProcessMember(speaks('Reading the config first', [{ kind: 'tool-call' }]), running)).toBe(false)
  })

  it('still folds reasoning-only and blank steps, and keeps narration visible after settlement', () => {
    const thought: ActivityNodeLike = {
      key: 't', kind: 'assistant-step', anchorSeq: 7, data: { blocks: [{ kind: 'reasoning', text: 'hmm' }] },
    }
    expect(isNarrationStep(thought)).toBe(false)
    expect(isNarrationStep(speaks(' 	 '))).toBe(false)
    expect(isNarrationStep({ kind: 'user', data: {} })).toBe(false)
    expect(isNarrationStep({ kind: 'assistant-step', data: null })).toBe(false)
    expect(isProcessMember(thought, running)).toBe(true)
    expect(isProcessMember(thought, { startSeq: 1, endSeq: 20 })).toBe(true)
    expect(isProcessMember(speaks('Reading the config first'), { startSeq: 1, endSeq: 20 })).toBe(false)
  })
})

describe('item facts for the timeline', () => {
  it('keeps the first line of a failed call output and drops it for a successful one', () => {
    const failed = tool('bash', { command: 'x' }, { kind: 'tool-result', isError: true, content: [{ kind: 'text', text: '\nboom\nstack' }] })
    expect(activityItemFromNode(failed).errorText).toBe('boom')
    const fine = tool('bash', { command: 'x' }, { kind: 'tool-result', isError: false, content: [{ kind: 'text', text: 'boom' }] })
    expect(activityItemFromNode(fine).errorText).toBeUndefined()
    const bare = tool('bash', { command: 'x' }, { kind: 'tool-result', isError: true })
    expect(activityItemFromNode(bare).errorText).toBeUndefined()
  })

  it('detects non-zero shell exit codes, signals, and timeouts even when isError is false', () => {
    const failedExit = tool('bash', { command: 'pnpm test' }, {
      kind: 'tool-result', isError: false, content: [{ kind: 'text', text: 'FAIL foo.spec.ts\n[exit code: 1]' }],
    })
    expect(activityItemFromNode(failedExit)).toMatchObject({ status: 'error', errorText: 'FAIL foo.spec.ts' })

    const zeroExit = tool('pwsh', { command: 'pnpm test' }, {
      kind: 'tool-result', isError: false, content: [{ kind: 'text', text: 'PASS\n[exit code: 0]' }],
    })
    expect(activityItemFromNode(zeroExit)).toMatchObject({ status: 'ok' })
    expect(activityItemFromNode(zeroExit).errorText).toBeUndefined()

    const killed = tool('bash', { command: 'sleep 9' }, {
      kind: 'tool-result', isError: false, content: [{ kind: 'text', text: '[killed by signal: SIGTERM]' }],
    })
    expect(activityItemFromNode(killed).status).toBe('error')

    const timedOut = tool('bash', { command: 'sleep 9' }, {
      kind: 'tool-result', isError: false, content: [{ kind: 'text', text: 'partial\n[timed out after 5000ms]' }],
    })
    expect(activityItemFromNode(timedOut).status).toBe('error')
  })

  it('marks a step that speaks without reasoning as narration', () => {
    const say = (blocks: unknown[]): ActivityNodeLike => ({ key: 'k', kind: 'assistant-step', anchorSeq: 1, data: { blocks } })
    expect(activityItemFromNode(say([{ kind: 'text', text: 'Hola' }])).narration).toBe(true)
    expect(activityItemFromNode(say([{ kind: 'reasoning', text: 'Pienso' }, { kind: 'text', text: 'Hola' }])).narration).toBeUndefined()
    expect(activityItemFromNode(say([])).narration).toBeUndefined()
  })
})

describe('group recency', () => {
  it('counts visible groups from the newest and ignores reasoning groups', () => {
    const think: ActivityNodeLike = {
      key: 'r', kind: 'assistant-step', anchorSeq: 50, data: { blocks: [{ kind: 'reasoning', text: 'plan' }] },
    }
    const read = tool('read', { path: 'a' }, done)
    const edit = tool('edit', { path: 'a' }, done)
    const run = tool('bash', { command: 'ls' }, done)
    const membership = groupMembership(groupActivity(items([read, think, edit, run])))
    expect([read, think, edit, run].map(node => membership.get(node.key)?.recency)).toEqual([2, 0, 1, 0])
  })
})

describe('files changed by terminal commands', () => {
  const command = (key: string, meta: unknown, isError = false) => activityItemFromNode({
    key, kind: 'tool-call',
    data: { root: { callId: key, call: { name: 'pwsh', argsRaw: '{}' }, kind: 'tool-result', isError, meta } },
  })

  it('counts each file once across commands, including failed ones and unlisted paths', () => {
    const changed = (...paths: string[]) => ({ changedFiles: { files: paths.map(path => ({ path, change: 'modified' })), omitted: 0 } })
    const items = [
      command('a', changed('x.txt', 'y.txt')),
      command('b', changed('y.txt'), true),
      command('c', { changedFiles: { files: [{ path: 'z.txt' }, null], omitted: 4 } }),
      command('d', { changedFiles: { files: 'bad' } }),
    ]
    expect(countShellChanges(items)).toBe(7)
    expect(countShellChanges([command('e', undefined)])).toBe(0)
  })
})

describe('turnFinished', () => {
  it('keeps the finished check for completed turns only', () => {
    for (const kind of [undefined, 'completed', 'max-tokens']) expect(turnFinished(kind)).toBe(true)
    for (const kind of ['error', 'aborted', 'blocked', 'interrupted']) expect(turnFinished(kind)).toBe(false)
  })
})
