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
  ApprovalDecisionChatData, DeniedApprovalOutcome,
} from '../src/client/approval-decision.ts'
import { approvalDecisionDefinition } from '../src/client/approval-decision.ts'
import type { ApprovalComposerProps } from '../src/client/contract/slots.ts'
import { PendingApproval } from '../src/client/contract/slots.ts'
import { apply, inject } from '../src/client/index.ts'
import { apply as nodeApply } from '../src/index.ts'

type ApprovalListener = (
  this: Context,
  request: {
    toolName: string
    callId?: string
    reason?: string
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

function setupPlugin(): PluginBench {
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
  ctx.provide('sessions', { scopeOf } as never)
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

function panelProps(
  pending: PendingApproval,
  renderSlot: ApprovalComposerProps['renderSlot'] = vi.fn(() => null),
): ApprovalComposerProps {
  const messages: Record<string, string> = {
    waiting: 'Waiting',
    'detail.aria': 'Approval details',
    escalation: `Tool ${pending.toolName} asks`,
    consequence: 'Rejecting denies this request.',
    reject: 'Reject',
    allowOnce: 'Allow once',
  }
  return {
    matched: pending,
    renderSlot,
    t: (key: string) => messages[key] ?? key,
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

function decidedAt(seq: number, id: string, outcome: string): ConversationMatch {
  return {
    event: {
      type: 'approval/decided',
      seq,
      time: seq * 10,
      data: { id, outcome },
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
  const messages: Record<string, string> = {
    'outcome.rejected.title': 'Approval rejected',
    'outcome.rejected.detail': '{toolName} did not run with elevated access.',
    'outcome.cancelled.title': 'Approval cancelled',
    'outcome.cancelled.detail': '{toolName} did not run; the request was withdrawn before a decision.',
    'outcome.unavailable.title': 'Approval unavailable',
    'outcome.unavailable.detail': 'No one answered the request, so {toolName} did not run.',
  }
  const noticeProps = (data: ApprovalDecisionChatData): ApprovalDecisionNoticeProps => ({
    node: { kind: 'approval-decision', data },
    t: (key: string, params?: Record<string, unknown>) => {
      const toolName = params?.toolName
      return (messages[key] ?? key)
        .replace('{toolName}', typeof toolName === 'string' ? toolName : '')
    },
  }) as unknown as ApprovalDecisionNoticeProps

  const cases: readonly {
    outcome: DeniedApprovalOutcome
    title: string
    detail: string
  }[] = [
    { outcome: 'rejected', title: 'Approval rejected', detail: 'bash did not run with elevated access.' },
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
})

describe('package entries', () => {
  it('declares its service edges and keeps the Host half inert', () => {
    expect(inject).toEqual(['sessions', 'remote', 'uiSession', 'uiConversation', 'slots', 'locale'])
    expect(() => { nodeApply() }).not.toThrow()
  })
})
