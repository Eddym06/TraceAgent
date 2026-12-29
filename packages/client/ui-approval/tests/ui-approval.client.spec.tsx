// @vitest-environment jsdom
import { Context } from '@eddym06/cordis'
import { createScope, scopeOf } from '@eddym06/traceagent-api-session-controller/client'
import type { ToolCallId } from '@eddym06/traceagent-llm'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ConversationLocation, ConversationMatch, ConversationNodeDefinition,
  ConversationStartMatch,
} from '@eddym06/traceagent-client-ui-conversation/client'
import type { SessionEvent } from '@eddym06/traceagent-session/types'
import { ApprovalCommand } from '../src/client/ApprovalCommand.tsx'
import {
  ApprovalDecisionNotice, type ApprovalDecisionNoticeProps,
} from '../src/client/ApprovalDecisionNotice.tsx'
import { ApprovalPanel } from '../src/client/ApprovalPanel.tsx'
import type {
  ApprovalAutoApprovedBy, ApprovalDecisionChatData, DeniedApprovalOutcome,
} from '../src/client/approval-decision.ts'
import { approvalDecisionDefinition } from '../src/client/approval-decision.ts'
import type { ApprovalComposerProps } from '../src/client/contract/slots.ts'
import { ApprovalQueueStore, PendingApproval } from '../src/client/contract/slots.ts'
import { apply, inject } from '../src/client/index.ts'
import { en as approvalMessages } from '../src/client/locales.ts'
import { apply as nodeApply } from '../src/index.ts'

type ApprovalListener = (
  this: Context,
  request: {
    toolName: string
    callId?: string
    reason?: string
    risk?: 'low' | 'medium' | 'high'
    reversible?: boolean
    summary?: string
    recommendation?: 'allow' | 'deny'
    signal?: AbortSignal
  },
  next: () => Promise<'unavailable'>,
) => Promise<unknown>

interface PluginBench {
  readonly ctx: Context
  readonly listener: ApprovalListener
  readonly pending: { getSnapshot(): readonly PendingApproval[] }
  readonly registerPendingInteraction: ReturnType<typeof vi.fn>
  readonly disposeSlot: ReturnType<typeof vi.fn>
  readonly disposeLocale: ReturnType<typeof vi.fn>
  readonly register: ReturnType<typeof vi.fn>
  readonly injectSlot: ReturnType<typeof vi.fn>
  readonly definitions: ConversationNodeDefinition[]
  releasePending(): Promise<void>
  registration(): {
    options: {
      select(props: { pendingInteraction: PendingApproval | undefined }): PendingApproval | null
    }
    component: unknown
  }
  chatRegistration(): {
    options: { name: string; key: string; locale: string }
    component: unknown
  }
  detailRegistration(): {
    options: { name: string }
    component: unknown
  }
}

function setupPlugin(
  sessionsById: Readonly<Record<string, { readonly parentId?: SessionId; readonly displayTitle?: string }>> = {},
): PluginBench {
  const ctx = new Context()
  let listener: ApprovalListener | undefined
  type Registration = {
    options: {
      name?: string
      key?: string
      locale?: string
      select?(props: { pendingInteraction: PendingApproval | undefined }): PendingApproval | null
    }
    component: unknown
  }
  const registrations: Registration[] = []
  const definitions: ConversationNodeDefinition[] = []
  const disposeSlot = vi.fn()
  const disposeLocale = vi.fn()
  const pending = new Map<PendingApproval, () => Promise<void>>()
  const registerPendingInteraction = vi.fn((_precedence: (value: PendingApproval) => number) => (
    value: PendingApproval,
    delegate: () => Promise<void>,
  ) => {
    _precedence(value)
    pending.set(value, delegate)
    return () => { pending.delete(value) }
  })
  const register = vi.fn((
    options: Registration['options'],
    component: unknown,
  ) => {
    registrations.push({ options, component })
    return disposeSlot
  })
  const injectSlot = vi.fn((_name: string, mount: () => () => void) => {
    const dispose = ctx.effect(() => mount())
    return () => { void dispose() }
  })
  ctx.provide('remote', {
    $on: (_event: string, callback: ApprovalListener) => {
      listener = callback
      return () => {}
    },
  } as never)
  ctx.provide('sessions', {
    scopeOf,
    list: {
      getSnapshot: () => ({ byId: sessionsById }),
      subscribe: () => () => {},
    },
  } as never)
  ctx.provide('uiSession', { registerPendingInteraction } as never)
  ctx.provide('uiConversation', {
    events: { register: vi.fn((definition: ConversationNodeDefinition) => {
      definitions.push(definition)
      return () => {}
    }) },
  } as never)
  ctx.provide('slots', { inject: injectSlot, register } as never)
  ctx.provide('locale', {
    register: vi.fn(() => disposeLocale),
  } as never)

  apply(ctx)
  if (listener === undefined) throw new Error('approval listener was not registered')
  return {
    ctx,
    listener,
    pending: { getSnapshot: () => [...pending.keys()] },
    registerPendingInteraction,
    disposeSlot,
    disposeLocale,
    register,
    injectSlot,
    definitions,
    async releasePending() {
      const delegates = [...pending.values()]
      pending.clear()
      await Promise.allSettled(delegates.map(delegate => delegate()))
    },
    registration: () => {
      const registration = registrations.find(entry => entry.options.name === 'conversation.composer')
      if (registration?.options.select === undefined) {
        throw new Error('approval slot was not registered')
      }
      return {
        options: {
          select: props => registration.options.select!(props),
        },
        component: registration.component,
      }
    },
    chatRegistration: () => {
      const registration = registrations.find(entry => entry.options.name === 'conversation.chat.node')
      if (registration === undefined) throw new Error('approval chat slot was not registered')
      return {
        options: {
          name: registration.options.name ?? '',
          key: registration.options.key ?? '',
          locale: registration.options.locale ?? '',
        },
        component: registration.component,
      }
    },
    detailRegistration: () => {
      const registration = registrations.find(entry => entry.options.name === 'conversation.approval.detail')
      if (registration === undefined) throw new Error('approval detail slot was not registered')
      return {
        options: { name: registration.options.name ?? '' },
        component: registration.component,
      }
    },
  }
}

const id = (value: string): SessionId => value as SessionId

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('PendingApproval', () => {
  it('resolves once, removes its abort listener, and ignores later abort cleanup', async () => {
    const controller = new AbortController()
    const remove = vi.spyOn(controller.signal, 'removeEventListener')
    const pending = new PendingApproval(id('s1'), {
      toolName: 'bash',
      callId: 'call-1' as ToolCallId,
      reason: 'needs access',
      signal: controller.signal,
    })

    await pending.answer('allowed-once')

    await expect(pending.result).resolves.toBe('allowed-once')
    expect(pending.sessionId).toBe(id('s1'))
    expect(pending.toolName).toBe('bash')
    expect(pending.callId).toBe('call-1')
    expect(pending.reason).toBe('needs access')
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(() => { pending.abort(new Error('late')) }).not.toThrow()
    expect(() => { pending.delegate() }).not.toThrow()
    await expect(pending.answer('rejected')).rejects.toThrow(/already settled/)
  })

  it('rejects with an already-aborted signal reason', async () => {
    const controller = new AbortController()
    const reason = new Error('host cancelled')
    controller.abort(reason)

    const pending = new PendingApproval(id('s1'), {
      toolName: 'read',
      signal: controller.signal,
    })

    await expect(pending.result).rejects.toBe(reason)
  })

  it('uses a stable fallback when an abort signal supplies no reason', async () => {
    const signal = {
      aborted: true,
      reason: undefined,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as AbortSignal

    const pending = new PendingApproval(id('s1'), { toolName: 'read', signal })

    await expect(pending.result).rejects.toThrow('approval request was aborted')
  })

  it('rejects an unanswered request explicitly without an AbortSignal', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'write' })
    const reason = new Error('scope released')

    pending.abort(reason)

    await expect(pending.result).rejects.toBe(reason)
  })

  it('wraps a non-Error answer settlement failure with its cause', async () => {
    const failure = 'resolve failed'
    const completion = Promise.withResolvers<'allowed-once' | 'rejected'>()
    const withResolvers = vi.spyOn(Promise, 'withResolvers').mockImplementationOnce(() => ({
      promise: completion.promise,
      resolve: () => { throw failure },
      reject: completion.reject,
    }))
    const pending = new PendingApproval(id('s1'), { toolName: 'write' })
    withResolvers.mockRestore()

    const settlement = await pending.answer('allowed-once').catch((error: unknown) => error)

    expect(settlement).toBeInstanceOf(Error)
    expect(settlement).toMatchObject({
      message: 'pending approval settlement failed',
      cause: failure,
    })
    completion.resolve('allowed-once')
    await expect(pending.result).resolves.toBe('allowed-once')
  })
})

describe('approval Remote Event consumer', () => {
  it('delegates an event that has no Agent scope', async () => {
    const bench = setupPlugin()
    const next = vi.fn(() => Promise.resolve<'unavailable'>('unavailable'))

    await expect(bench.listener.call(bench.ctx, { toolName: 'bash' }, next))
      .resolves.toBe('unavailable')
    expect(next).toHaveBeenCalledOnce()
    expect(bench.pending.getSnapshot()).toEqual([])
    expect(bench.register).toHaveBeenCalledTimes(3)
  })

  it('publishes one scoped takeover, returns the answer, and keeps stable registrations', async () => {
    const bench = setupPlugin()
    const scope = createScope(bench.ctx, id('s1'))
    await scope.fiber.await()
    const controller = new AbortController()
    const next = vi.fn(() => Promise.resolve<'unavailable'>('unavailable'))
    const result = bench.listener.call(scope.ctx, {
      toolName: 'bash',
      callId: 'call-1',
      reason: 'needs access',
      signal: controller.signal,
    }, next)
    const pending = bench.pending.getSnapshot()[0]!
    const { options, component } = bench.registration()

    expect(component).toBe(ApprovalPanel)
    expect(options.select({ pendingInteraction: undefined })).toBeNull()
    expect(options.select({ pendingInteraction: pending })).toBe(pending)
    expect(pending).toMatchObject({
      kind: 'approval',
      sessionId: id('s1'),
      toolName: 'bash',
      callId: 'call-1',
      reason: 'needs access',
    })

    await pending.answer('allowed-once')

    await expect(result).resolves.toBe('allowed-once')
    expect(next).not.toHaveBeenCalled()
    expect(bench.pending.getSnapshot()).toEqual([])
    expect(bench.register).toHaveBeenCalledTimes(3)
    expect(bench.disposeSlot).not.toHaveBeenCalled()
    await scope.fiber.dispose()
  })

  it('propagates request cancellation after removing the pending object', async () => {
    const bench = setupPlugin()
    const scope = createScope(bench.ctx, id('s1'))
    await scope.fiber.await()
    const controller = new AbortController()
    const reason = new Error('cancelled by host')
    const result = bench.listener.call(scope.ctx, {
      toolName: 'bash',
      signal: controller.signal,
    }, () => Promise.resolve('unavailable'))
    expect(bench.pending.getSnapshot()).toHaveLength(1)

    controller.abort(reason)

    await expect(result).rejects.toBe(reason)
    expect(bench.pending.getSnapshot()).toEqual([])
    expect(bench.disposeSlot).not.toHaveBeenCalled()
    await scope.fiber.dispose()
  })

  it('delegates an active request when its interaction domain unloads', async () => {
    const bench = setupPlugin()
    const scope = createScope(bench.ctx, id('s1'))
    await scope.fiber.await()
    const next = vi.fn(() => Promise.resolve<'unavailable'>('unavailable'))
    const result = bench.listener.call(scope.ctx, { toolName: 'bash' }, next)
    expect(bench.pending.getSnapshot()).toHaveLength(1)

    await bench.releasePending()

    await expect(result).resolves.toBe('unavailable')
    expect(next).toHaveBeenCalledOnce()
    expect(bench.pending.getSnapshot()).toEqual([])
    await scope.fiber.dispose()
  })

  it('publishes a scoped request without optional request metadata', async () => {
    const bench = setupPlugin()
    const scope = createScope(bench.ctx, id('s1'))
    await scope.fiber.await()
    const result = bench.listener.call(scope.ctx, { toolName: 'read' }, () => Promise.resolve('unavailable'))
    const pending = bench.pending.getSnapshot()[0]!

    await pending.answer('rejected')

    await expect(result).resolves.toBe('rejected')
    expect(pending).toMatchObject({ toolName: 'read' })
    expect(pending.callId).toBeUndefined()
    expect(pending.reason).toBeUndefined()
    await scope.fiber.dispose()
  })

  it('removes stable registrations with the plugin lifetime', async () => {
    const bench = setupPlugin()
    await bench.ctx.fiber.dispose()
    expect(bench.disposeSlot).toHaveBeenCalledTimes(3)
    expect(bench.disposeLocale).toHaveBeenCalledOnce()
  })

  it('registers the approval outcome Definition and its keyed Chat renderer', () => {
    const bench = setupPlugin()
    expect(bench.definitions).toEqual([approvalDecisionDefinition])
    expect(bench.chatRegistration()).toMatchObject({
      options: { name: 'conversation.chat.node', key: 'approval-decision', locale: 'approval' },
      component: ApprovalDecisionNotice,
    })
    expect(bench.detailRegistration()).toMatchObject({
      options: { name: 'conversation.approval.detail' },
      component: ApprovalCommand,
    })
  })
})

function formatCopy(template: string, params?: Record<string, unknown>): string {
  if (params === undefined) return template
  let out = template
  for (const [k, v] of Object.entries(params)) {
    out = out.replaceAll(`{${k}}`, String(v))
  }
  return out
}

function panelProps(
  pending: PendingApproval,
  renderSlot: ApprovalComposerProps['renderSlot'] = vi.fn(() => null),
  queue?: readonly PendingApproval[],
): ApprovalComposerProps {
  const messages: Record<string, string> = {
    ...approvalMessages,
    waiting: 'Waiting',
    'detail.aria': 'Approval details',
    escalation: `Tool ${pending.toolName} asks`,
    consequence: 'Rejecting denies this request.',
    reject: 'Reject',
    allowOnce: 'Allow once',
  }
  return {
    matched: pending,
    ...(queue === undefined ? {} : { queue }),
    renderSlot,
    t: (key: string, params?: Record<string, unknown>) => formatCopy(messages[key] ?? key, params),
  } as unknown as ApprovalComposerProps
}

describe('ApprovalPanel', () => {
  it('renders fallback copy without detail and returns rejection', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'bash' })
    const props = panelProps(pending)
    render(<ApprovalPanel {...props} />)

    expect(screen.getByText('Tool bash asks')).toBeTruthy()
    expect(screen.getByText('Rejecting denies this request.')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Approval details' })).toBeTruthy()
    expect(props.renderSlot).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))

    await expect(pending.result).resolves.toBe('rejected')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Reject' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Allow once' }).disabled).toBe(true)
  })

  it('shows a reason the Host names in the dictionary of the page, and any other as written', () => {
    const named = new PendingApproval(id('s1'), { toolName: 'bash', reason: 'Host sentence', reasonCode: 'confirm.gitPush' })
    render(<ApprovalPanel {...panelProps(named)} />)
    expect(screen.getByText(approvalMessages['reason.gitPush'])).toBeTruthy()
    expect(screen.queryByText('Host sentence')).toBeNull()
    cleanup()
    const unknown = new PendingApproval(id('s1'), { toolName: 'bash', reason: 'Host sentence', reasonCode: 'confirm.unheard' })
    render(<ApprovalPanel {...panelProps(unknown)} />)
    expect(screen.getByText('Host sentence')).toBeTruthy()
  })

  it.each([
    ['envylock.command', 'EnvyLock: use A_KEY, B_KEY in a command', 'reason.envylockCommand', 'A_KEY, B_KEY', ''],
    ['envylock.host', 'EnvyLock: send A_KEY to api.example.com:8443', 'reason.envylockHost', 'A_KEY', 'api.example.com:8443'],
    ['envylock.forget', 'EnvyLock: delete A_KEY', 'reason.envylockForget', 'A_KEY', ''],
    ['envylock.test', 'EnvyLock: test A_KEY@web/.env with api.example.com', 'reason.envylockTest', 'A_KEY@web/.env', 'api.example.com'],
    ['envylock.file', 'EnvyLock: write A_KEY, db.password to .env.local', 'reason.envylockFile', 'A_KEY, db.password', '.env.local'],
  ] as const)('names the stored values and the site of an %s question', (reasonCode, reason, key, names, host) => {
    render(<ApprovalPanel {...panelProps(new PendingApproval(id('s1'), { toolName: 'envylock_run', reason, reasonCode }))} />)
    expect(screen.getByText(approvalMessages[key].replace('{names}', names).replace('{host}', host))).toBeTruthy()
  })

  it('names the project whose conversations an agent wants to read', () => {
    render(<ApprovalPanel {...panelProps(new PendingApproval(id('s1'), { toolName: 'read_session', reason: 'Read the conversations of another project: C:/otro', reasonCode: 'sessions.otherProject' }))} />)
    expect(screen.getByText(approvalMessages['reason.sessionsOtherProject'].replace('{project}', 'C:/otro'))).toBeTruthy()
  })

  it('names the session an agent wants to write to', () => {
    render(<ApprovalPanel {...panelProps(new PendingApproval(id('s1'), { toolName: 'message_session', reason: 'Send a message to the agent of another session: Página', reasonCode: 'sessions.message' }))} />)
    expect(screen.getByText(approvalMessages['reason.sessionsMessage'].replace('{title}', 'Página'))).toBeTruthy()
  })

  it('names the project an agent wants to make of the conversation', () => {
    render(<ApprovalPanel {...panelProps(new PendingApproval(id('s1'), { toolName: 'turn_into_project', reason: 'Turn this conversation into a project: Calculadora', reasonCode: 'sessions.project' }))} />)
    expect(screen.getByText(approvalMessages['reason.sessionsProject'].replace('{title}', 'Calculadora'))).toBeTruthy()
  })

  it('says what a preview with the private settings means', () => {
    render(<ApprovalPanel {...panelProps(new PendingApproval(id('s1'), { toolName: 'preview_change', reason: 'Host sentence', reasonCode: 'proposal.realData' }))} />)
    expect(screen.getByText(approvalMessages['reason.proposalRealData'])).toBeTruthy()
  })

  it('says how far an allowed first use reaches, alone and in a tray', async () => {
    const first = new PendingApproval(id('s1'), { toolName: 'bash', reason: 'Host sentence', reasonCode: 'manual.firstUse' })
    render(<ApprovalPanel {...panelProps(first)} />)
    expect(screen.queryByRole('button', { name: approvalMessages.allowOnce })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: approvalMessages.allowHere }))
    await expect(first.result).resolves.toBe('allowed-once')
    cleanup()

    const site = new PendingApproval(id('s1'), { toolName: 'web_fetch', reasonCode: 'manual.newSite' })
    const push = new PendingApproval(id('s1'), { toolName: 'bash', reasonCode: 'confirm.gitPush' })
    render(<ApprovalPanel {...panelProps(site)} queue={[site, push]} />)
    expect(screen.getAllByRole('button', { name: approvalMessages.allowHere })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: approvalMessages.allowOnce })).toHaveLength(1)
  })

  it('renders correlated detail and returns allow-once', async () => {
    const pending = new PendingApproval(id('s1'), {
      toolName: 'bash',
      callId: 'call-1' as ToolCallId,
      reason: 'Run this exact command',
    })
    const renderSlot = vi.fn(() => <code>pnpm test</code>)
    render(<ApprovalPanel {...panelProps(pending, renderSlot)} />)

    expect(screen.getByText('Run this exact command')).toBeTruthy()
    expect(screen.getByText('pnpm test')).toBeTruthy()
    expect(renderSlot).toHaveBeenCalledWith('conversation.approval.detail', {
      callId: 'call-1',
    })
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }))

    await expect(pending.result).resolves.toBe('allowed-once')
  })

  it('re-enables actions when answering fails', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'bash' })
    vi.spyOn(pending, 'answer').mockRejectedValue(new Error('transport closed'))
    render(<ApprovalPanel {...panelProps(pending)} />)

    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Allow once' }).disabled).toBe(true)
    await waitFor(() => {
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Allow once' }).disabled).toBe(false)
    })
    pending.abort(new Error('test cleanup'))
    await pending.result.catch(() => {})
  })
})

const LOCATION: ConversationLocation = { kind: 'session' }

function askedAt(seq: number, data: { id: string; toolName: string; callId?: string }): ConversationStartMatch {
  return {
    event: { type: 'approval/asked', seq, time: seq * 10, data } as SessionEvent,
    role: 'start',
    location: LOCATION,
  }
}

function decidedAt(
  seq: number,
  id: string,
  outcome: string,
  autoApprovedBy?: ApprovalAutoApprovedBy,
): ConversationMatch {
  return {
    event: {
      type: 'approval/decided',
      seq,
      time: seq * 10,
      data: autoApprovedBy === undefined ? { id, outcome } : { id, outcome, autoApprovedBy },
    } as SessionEvent,
    role: 'update',
    location: LOCATION,
  }
}

type DecisionContext = Parameters<typeof approvalDecisionDefinition.start>[0]

function contextFor(start: ConversationStartMatch): DecisionContext {
  const id = (start.event.data as { id: string }).id
  return {
    key: `approval-decision:${id}`,
    kind: 'approval-decision',
    id,
    matches: [start],
    start,
    state: undefined,
    current: new Map(),
  }
}

describe('approval-decision Conversation Definition', () => {
  const reader: Parameters<typeof approvalDecisionDefinition.start>[2] = {
    previous: () => undefined,
  }

  it('matches the audit pair and folds a denied outcome into a process-independent notice', () => {
    const start = askedAt(2, { id: 'a1', toolName: 'bash', callId: 'call-1' })
    const decided = decidedAt(3, 'a1', 'rejected')
    expect(approvalDecisionDefinition.target).toBe('chat')
    expect(approvalDecisionDefinition.match(start.event)).toEqual({ id: 'a1', role: 'start' })
    expect(approvalDecisionDefinition.match(decided.event)).toEqual({ id: 'a1', role: 'update' })
    expect(approvalDecisionDefinition.match({ type: 'turn/start', seq: 1, time: 0, data: { turn: 1 } } as SessionEvent)).toBeNull()

    const context = contextFor(start)
    const state = approvalDecisionDefinition.start(context, start, reader)
    expect(state).toEqual({ toolName: 'bash', callId: 'call-1' })
    expect(approvalDecisionDefinition.buildViewNode?.(context)).toBeNull()
    expect(approvalDecisionDefinition.buildViewNode?.({ ...context, state })).toBeNull()

    const unrelated = { ...decided, event: { ...decided.event, type: 'tool/call' } } as ConversationMatch
    expect(approvalDecisionDefinition.update({ ...context, state }, unrelated)).toBe(state)

    const next = approvalDecisionDefinition.update({ ...context, state }, decided)
    expect(next).toMatchObject({
      toolName: 'bash',
      callId: 'call-1',
      outcome: 'rejected',
      decidedSeq: 3,
      decidedLocation: LOCATION,
    })
    const node = approvalDecisionDefinition.buildViewNode?.({
      ...context,
      matches: [start, decided],
      state: next,
    })
    expect(node).toMatchObject({
      kind: 'approval-decision',
      id: 'a1',
      target: 'chat',
      anchorSeq: 3,
      visibility: 'visible',
      processIndependent: true,
      location: LOCATION,
      data: { toolName: 'bash', callId: 'call-1', outcome: 'rejected' },
    })
  })

  it('hides a granted request and keeps the optional call id absent', () => {
    const start = askedAt(2, { id: 'a2', toolName: 'read' })
    const context = contextFor(start)
    const state = approvalDecisionDefinition.start(context, start, reader)
    expect(state).toEqual({ toolName: 'read' })
    const allowed = approvalDecisionDefinition.update(
      { ...context, state },
      decidedAt(3, 'a2', 'allowed-once'),
    )
    expect(allowed).toEqual({ toolName: 'read', outcome: 'allowed-once' })
    expect(approvalDecisionDefinition.buildViewNode?.({
      ...context,
      matches: [start, decidedAt(3, 'a2', 'allowed-once')],
      state: allowed,
    })).toBeNull()

    const denied = approvalDecisionDefinition.update(
      { ...context, state },
      decidedAt(4, 'a2', 'cancelled'),
    )
    const node = approvalDecisionDefinition.buildViewNode?.({
      ...context,
      matches: [start, decidedAt(4, 'a2', 'cancelled')],
      state: denied,
    })
    expect(node).toMatchObject({
      anchorSeq: 4,
      data: { toolName: 'read', outcome: 'cancelled' },
    })
    expect(node).not.toHaveProperty('data.callId')
  })

  it('rejects a start matched on the wrong event type', () => {
    const start = askedAt(2, { id: 'a1', toolName: 'bash' })
    const wrongStart = {
      ...start,
      event: decidedAt(3, 'a1', 'rejected').event,
    } as unknown as ConversationStartMatch
    expect(() => approvalDecisionDefinition.start(
      contextFor(start),
      wrongStart,
      reader,
    )).toThrow('approval-decision start requires approval/asked')
  })
})

describe('ApprovalDecisionNotice', () => {
  const noticeProps = (data: ApprovalDecisionChatData): ApprovalDecisionNoticeProps => ({
    node: { kind: 'approval-decision', data },
    t: (key: string, params?: Record<string, unknown>) =>
      formatCopy(approvalMessages[key as keyof typeof approvalMessages] ?? key, params),
  }) as unknown as ApprovalDecisionNoticeProps

  const cases: readonly {
    outcome: DeniedApprovalOutcome
    title: string
    detail: string
  }[] = [
    { outcome: 'rejected', title: 'Approval rejected', detail: 'bash did not run.' },
    { outcome: 'cancelled', title: 'Approval cancelled', detail: 'bash did not run; the request was withdrawn before a decision.' },
    { outcome: 'unavailable', title: 'Approval unavailable', detail: 'No one answered the request, so bash did not run.' },
  ]

  it.each(cases)('renders the $outcome outcome as a status notice', ({ outcome, title, detail }) => {
    render(<ApprovalDecisionNotice {...noticeProps({ toolName: 'bash', outcome })} />)
    const notice = screen.getByRole('status')
    expect(notice.getAttribute('data-outcome')).toBe(outcome)
    expect(screen.getByText(title)).toBeTruthy()
    expect(screen.getByText(detail)).toBeTruthy()
    cleanup()
  })

  it.each<{ by: ApprovalAutoApprovedBy; label: string }>([
    { by: 'guided', label: 'Guided' },
    { by: 'autonomous', label: 'Autonomous' },
    { by: 'policy', label: 'Policy' },
  ])('renders auto-approved $by notice cleanly', ({ by, label }) => {
    render(<ApprovalDecisionNotice {...noticeProps({ toolName: 'edit', outcome: 'allowed-once', autoApprovedBy: by })} />)
    const notice = screen.getByRole('status')
    expect(notice.getAttribute('data-outcome')).toBe('allowed-once')
    expect(notice.getAttribute('data-auto-approved')).toBe(by)
    expect(screen.getByText(`Auto-approved (${label})`)).toBeTruthy()
    expect(screen.getByText(`edit ran under ${label} mode without manual confirmation.`)).toBeTruthy()
    cleanup()
  })
})

describe('approvalDecisionDefinition auto-approved notices', () => {
  const reader: Parameters<typeof approvalDecisionDefinition.start>[2] = {
    previous: () => undefined,
  }

  it.each<ApprovalAutoApprovedBy>(['guided', 'autonomous', 'policy'])(
    'emits an approval-decision notice when allowed-once carries autoApprovedBy=%s',
    (by) => {
      const start = askedAt(10, { id: 'auto-1', toolName: 'bash', callId: 'call-auto' })
      const decided = decidedAt(11, 'auto-1', 'allowed-once', by)
      const context = contextFor(start)
      const state = approvalDecisionDefinition.start(context, start, reader)
      const next = approvalDecisionDefinition.update({ ...context, state }, decided)
      const node = approvalDecisionDefinition.buildViewNode?.({
        ...context,
        matches: [start, decided],
        state: next,
      })
      expect(node).toMatchObject({
        anchorSeq: 11,
        visibility: 'visible',
        data: { toolName: 'bash', callId: 'call-auto', outcome: 'allowed-once', autoApprovedBy: by },
      })
    },
  )
})

describe('ApprovalQueueStore and DecisionTray', () => {
  it('groups approvals across root and multi-level descendant child sessions cleanly', () => {
    const store = new ApprovalQueueStore()
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    expect(store.getVersion()).toBe(0)

    const rootItem = new PendingApproval(id('s1'), { toolName: 'edit', riskLevel: 'low', reversible: true })
    const childItem = new PendingApproval(id('s1-child'), { toolName: 'bash', riskLevel: 'medium', reversible: false })
    const grandchildItem = new PendingApproval(id('s1-grandchild'), { toolName: 'write', riskLevel: 'high' })
    const unrelated = new PendingApproval(id('s2'), { toolName: 'bash' })

    const rmRoot = store.add(rootItem)
    const rmChild = store.add(childItem)
    const rmGrandchild = store.add(grandchildItem)
    const rmUnrelated = store.add(unrelated)
    expect(store.getVersion()).toBe(4)
    expect(listener).toHaveBeenCalledTimes(4)
    expect(store.getSnapshot()).toEqual([rootItem, childItem, grandchildItem, unrelated])

    const grouped = store.forRoot(rootItem, {
      s1: {},
      's1-child': { parentId: id('s1') },
      's1-grandchild': { parentId: id('s1-child') },
      s2: {},
    })
    expect(grouped).toEqual([rootItem, childItem, grandchildItem])

    rmChild()
    rmChild()
    expect(store.getVersion()).toBe(5)
    expect(store.getSnapshot()).toEqual([rootItem, grandchildItem, unrelated])

    unsubscribe()
    rmRoot()
    rmGrandchild()
    rmUnrelated()
    expect(listener).toHaveBeenCalledTimes(5)
  })

  it('forwards risk metadata, origin title, and live relatedQueue in scoped requests', async () => {
    const bench = setupPlugin({
      s1: { displayTitle: 'Main session' },
      's1-child': { parentId: id('s1'), displayTitle: 'Research worker' },
    })
    const parentScope = createScope(bench.ctx, id('s1'))
    const childScope = createScope(bench.ctx, id('s1-child'))
    await Promise.all([parentScope.fiber.await(), childScope.fiber.await()])

    const p1 = bench.listener.call(parentScope.ctx, {
      toolName: 'edit',
      reason: 'edit src/index.ts',
      risk: 'low',
      reversible: true,
      summary: 'Update src/index.ts',
      recommendation: 'allow',
    }, () => Promise.resolve('unavailable'))

    const p2 = bench.listener.call(childScope.ctx, {
      toolName: 'bash',
      reason: 'rm -rf tmp',
      risk: 'high',
      reversible: false,
      summary: 'Remove temp directory',
      recommendation: 'deny',
    }, () => Promise.resolve('unavailable'))

    const [first, second] = bench.pending.getSnapshot()
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(first!.riskLevel).toBe('low')
    expect(first!.reversible).toBe(true)
    expect(first!.summary).toBe('Update src/index.ts')
    expect(first!.recommendation).toBe('allow-once')
    expect(second!.riskLevel).toBe('high')
    expect(second!.recommendation).toBe('reject')
    expect(second!.originSessionTitle).toBe('Research worker')
    expect(first!.relatedQueue?.()).toEqual([first, second])
    expect(first!.queueVersion?.()).toBe(2)

    await first!.answer('allowed-once')
    await second!.answer('rejected')
    await expect(p1).resolves.toBe('allowed-once')
    await expect(p2).resolves.toBe('rejected')
    await Promise.all([parentScope.fiber.dispose(), childScope.fiber.dispose()])
  })

  it('renders single-item metadata badges and reversible/irreversible seals', () => {
    const pending = new PendingApproval(id('s1'), {
      toolName: 'edit',
      riskLevel: 'low',
      reversible: true,
      summary: 'Patch config.ts',
      reason: 'Need updated timeout value',
      recommendation: 'allow-once',
    })
    const { container } = render(<ApprovalPanel {...panelProps(pending)} />)
    expect(container.querySelector('[data-tray]')?.getAttribute('data-tray')).toBe('single')
    expect(screen.getByText('Low risk')).toBeTruthy()
    expect(screen.getByText('↺ checkpoint')).toBeTruthy()
    expect(screen.getByText('Patch config.ts')).toBeTruthy()
    expect(screen.getByText('Need updated timeout value')).toBeTruthy()
    expect(screen.getByText('Recommended: allow once')).toBeTruthy()
    cleanup()

    const highRisk = new PendingApproval(id('s1'), {
      toolName: 'bash',
      riskLevel: 'high',
      reversible: false,
      recommendation: 'reject',
    })
    render(<ApprovalPanel {...panelProps(highRisk)} />)
    expect(screen.getByText('High risk')).toBeTruthy()
    expect(screen.getByText('irreversible')).toBeTruthy()
    expect(screen.getByText('Recommended: review carefully')).toBeTruthy()
  })

  it('renders a multi-request DecisionTray where Allow recommended excludes high-risk items and Reject all settles remaining items', async () => {
    const lowItem = new PendingApproval(id('s1'), {
      toolName: 'edit',
      riskLevel: 'low',
      reversible: true,
      summary: 'Edit safe file',
      recommendation: 'allow-once',
    })
    const mediumItem = new PendingApproval(id('s1-sub'), {
      toolName: 'bash',
      riskLevel: 'medium',
      reversible: false,
      summary: 'Run unit tests',
      originSessionTitle: 'Subagent worker',
    })
    const highItem = new PendingApproval(id('s1'), {
      toolName: 'bash',
      riskLevel: 'high',
      reversible: false,
      summary: 'Force push main',
      recommendation: 'reject',
    })

    const store = new ApprovalQueueStore()
    store.add(lowItem)
    store.add(mediumItem)
    store.add(highItem)

    const wiredPrimary = new PendingApproval(id('s1'), {
      toolName: lowItem.toolName,
      riskLevel: 'low',
      reversible: true,
      summary: 'Edit safe file',
      recommendation: 'allow-once',
      relatedQueue: () => [lowItem, mediumItem, highItem],
      subscribeQueue: store.subscribe,
      queueVersion: store.getVersion,
    })

    const { container } = render(<ApprovalPanel {...panelProps(wiredPrimary, vi.fn(() => null), [lowItem, mediumItem, highItem])} />)
    expect(container.querySelector('[data-tray]')?.getAttribute('data-tray')).toBe('multi')
    expect(screen.getByText('3 approvals pending')).toBeTruthy()
    expect(screen.getByText('From Subagent worker')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Allow recommended' }))
    await expect(lowItem.result).resolves.toBe('allowed-once')
    await expect(mediumItem.result).resolves.toBe('allowed-once')

    const rejectAll = screen.getByRole<HTMLButtonElement>('button', { name: 'Reject all' })
    expect(rejectAll.disabled).toBe(false)
    fireEvent.click(rejectAll)
    await expect(highItem.result).resolves.toBe('rejected')
  })

  it('re-enables tray actions if answering one item rejects with an error', async () => {
    const flaky = new PendingApproval(id('s1'), {
      toolName: 'edit',
      riskLevel: 'low',
      reversible: true,
    })
    const second = new PendingApproval(id('s1'), {
      toolName: 'bash',
      riskLevel: 'high',
      recommendation: 'reject',
    })
    const rejectAnswer = vi.spyOn(flaky, 'answer').mockRejectedValueOnce(new Error('network glitch'))

    render(<ApprovalPanel {...panelProps(flaky, vi.fn(() => null), [flaky, second])} />)
    const allowRecommended = screen.getByRole<HTMLButtonElement>('button', { name: 'Allow recommended' })
    fireEvent.click(allowRecommended)
    expect(rejectAnswer).toHaveBeenCalledWith('allowed-once')

    await waitFor(() => {
      expect(screen.getAllByRole<HTMLButtonElement>('button', { name: 'Allow once' })[0]!.disabled).toBe(false)
    })
    await flaky.answer('rejected')
    await second.answer('rejected')
  })
})

describe('package entries', () => {
  it('declares its service edges and keeps the Host half inert', () => {
    expect(inject).toEqual(['sessions', 'remote', 'uiSession', 'uiConversation', 'slots', 'locale'])
    expect(() => { nodeApply() }).not.toThrow()
  })
})

describe('a question that belongs to a subagent', () => {
  it('names the subagent and shows what the call would run in the open parent conversation', () => {
    const renderSlot = vi.fn(() => null)
    const named = new PendingApproval(id('child'), {
      toolName: 'bash', callId: 'c1' as never, detail: 'rm -rf build', originSessionTitle: 'Cleaner',
    })
    const view = render(<ApprovalPanel {...panelProps(named, renderSlot)} sessionId={id('parent')} />)
    expect(screen.getByText('From Cleaner')).toBeTruthy()
    expect(screen.getByText('rm -rf build')).toBeTruthy()
    expect(renderSlot).not.toHaveBeenCalled()
    view.rerender(<ApprovalPanel {...panelProps(named)} sessionId={id('child')} />)
    expect(screen.queryByText('From Cleaner')).toBeNull()
    const unnamed = new PendingApproval(id('child'), { toolName: 'bash' })
    view.rerender(<ApprovalPanel {...panelProps(unnamed)} sessionId={id('parent')} />)
    expect(screen.getByText('From a subagent')).toBeTruthy()
  })
})
