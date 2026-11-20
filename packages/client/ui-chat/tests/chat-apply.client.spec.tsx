// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import {
  SlotTestRuntime, TestRemote, stubSettingsScope, usePinnedBrowserLanguages,
} from '@eddym06/traceagent-client-test-runtime'
import { LocaleRuntime } from '@eddym06/traceagent-client-locale/client'
import { resolveSlotLabel } from '@eddym06/traceagent-client-ui-slots'
import type { ObservableSnapshot } from '@eddym06/traceagent-client-store'
import type { SessionBinding } from '@eddym06/traceagent-api-session-controller/client'
import type {
  SessionCheckpointStorageBySessionValue, SessionCheckpointUsageValue,
} from '@eddym06/traceagent-api-session-controller/types'
import type {
  SessionMergeApplyValue, SessionMergePreviewValue, SessionMergeProposalValue,
} from '@eddym06/traceagent-api-session-controller/types'
import { RemoteError, type RemoteResult } from '@eddym06/traceagent-typert-protocol'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { WorkspaceId } from '@eddym06/traceagent-workspace/types'
import {
  apply as applyConversation, inject as injectConversation,
} from '@eddym06/traceagent-client-ui-conversation/client'
import type {
  ConversationLocationDataSource, ConversationLocationDataStore, ConversationTurnDataMap,
} from '@eddym06/traceagent-client-ui-conversation/client'
import {
  apply as applyChat, EMPTY_CHAT_SNAPSHOT, inject as injectChat,
} from '@eddym06/traceagent-client-ui-chat/client'
import type {
  ChatNodeTurnDataInjected, ChatSnapshot, TranscriptViewRowInjected, UseChatNodeTurnData,
} from '@eddym06/traceagent-client-ui-chat/client'
import type { ModelPricingRowInjected } from '../src/client/settings/ModelPricingRow.tsx'
import { CHAT_SETTINGS_NAMESPACE, type ChatSettings } from '../src/chat-settings.ts'

declare module '@eddym06/traceagent-client-ui-conversation/client' {
  interface ConversationTurnDataMap {
    metric: number
  }
}

usePinnedBrowserLanguages('en-US')

const SID = 'session-1' as SessionId

async function bench() {
  const runtime = await SlotTestRuntime.create()
  const chatSettings = stubSettingsScope<ChatSettings>()
  runtime.ctx.provide('settingsScope', {
    bind: ({ namespace }: { namespace: string }) => namespace === CHAT_SETTINGS_NAMESPACE
      ? chatSettings.scope
      : stubSettingsScope().scope,
  } as never)
  runtime.ctx.provide('layout', { openRightbar: vi.fn(), closeRightbar: vi.fn() } as never)
  runtime.ctx.provide('sidebarRight', { openResource: vi.fn() } as never)
  runtime.ctx.provide('uiWorkspace', {
    openWorkspace: vi.fn(async (_workspaceId: WorkspaceId, beforeOpen: (id: SessionId) => void) => {
      beforeOpen(SID)
      runtime.sessions.open(SID)
    }),
    openSession: (id: SessionId) => { runtime.sessions.open(id) },
  } as never)
  const checkpointUsage = vi.fn(async (): Promise<RemoteResult<SessionCheckpointUsageValue>> => ({
    ok: true, value: { available: true, blobs: 2, manifests: 1, bytesTotal: 128 },
  }))
  const checkpointStorageBySession = vi.fn(async (): Promise<RemoteResult<SessionCheckpointStorageBySessionValue>> => ({
    ok: true, value: { available: true, sessions: [], totalBytesStore: 128 },
  }))
  const mergePlan = {
    baseManifestId: 'base', destManifestId: 'dest', incomingManifestId: 'incoming',
    autoApply: [], textMerge: [], conflicts: [],
  }
  const workspaceMergePreview = vi.fn(async (): Promise<RemoteResult<SessionMergePreviewValue>> => ({
    ok: true, value: { parentSessionId: SID, plan: mergePlan },
  }))
  const workspaceMergePropose = vi.fn(async (): Promise<RemoteResult<SessionMergeProposalValue>> => ({
    ok: true, value: { proposals: [] },
  }))
  const workspaceMergeApply = vi.fn(async (): Promise<RemoteResult<SessionMergeApplyValue>> => ({
    ok: true, value: { resultManifestId: 'merged' },
  }))
  new TestRemote(runtime.ctx, {
    session: {
      openWorkspacePath: vi.fn(async () => ({ ok: true, value: { opened: true } })),
      checkpointUsage,
      checkpointStorageBySession,
      workspaceMergePreview,
      workspaceMergePropose,
      workspaceMergeApply,
    },
  })
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.root.declare({
    'main': { kind: 'keyed', scope: 'root' },
    'settings.general.item': { kind: 'list', scope: 'root' },
  }, (_props: { renderSlot?: unknown }) => null)
  const conversation = await runtime.mount({
    inject: [...injectConversation],
    apply: applyConversation,
  })
  const provide = vi.spyOn(runtime.ctx.uiSession, 'provide')
  const chat = await runtime.mount({ inject: [...injectChat], apply: applyChat })
  const sourceDescriptor = provide.mock.calls[0]?.[0]
  if (sourceDescriptor === undefined) throw new Error('ui-chat did not provide its standard source')
  return {
    runtime, conversation, chat, chatSettings, sourceDescriptor, checkpointUsage,
    workspaceMergePreview, workspaceMergePropose, workspaceMergeApply, mergePlan,
  }
}

function storeOf(runtime: SlotTestRuntime, key: 'conversation.session' | 'conversation.session.header' | 'conversation.view') {
  return (runtime.slots.entries(key)[0] as { store?: unknown } | undefined)?.store
}

describe('Chat apply wiring', () => {
  it('contributes Chat View, node renderers, and stats', async () => {
    const b = await bench()
    const views = b.runtime.slots.entries('conversation.view')
    expect(views.map(row => row.options.id)).toEqual(['chat'])
    expect(resolveSlotLabel(views[0]?.options.label)).toBe('Chat')
    expect(b.runtime.slots.spec('conversation.chat.node'))
      .toMatchObject({ kind: 'keyed', scope: 'session' })
    expect(b.runtime.slots.entries('conversation.composer.dock').map(row => row.options.id))
      .toEqual(['stats'])
    expect(b.runtime.slots.entries('settings.general.item').map(row => row.options.id))
      .toEqual(['transcript-view', 'checkpoint-storage', 'model-pricing', 'composer-enter'])
    await b.runtime.dispose()
  })

  it('mirrors the Host transcript preference into its Settings row', async () => {
    const b = await bench()
    const row = b.runtime.slots.entries('settings.general.item')
      .find(entry => entry.options.id === 'transcript-view')!
    const face = (row.inject as unknown as () => TranscriptViewRowInjected)()

    expect(face.hooks.transcriptView.getSnapshot()).toBe('compact')
    face.setTranscriptView('normal')
    expect(face.hooks.transcriptView.getSnapshot()).toBe('normal')
    expect(b.chatSettings.set).toHaveBeenCalledWith('transcriptView', 'normal')

    b.chatSettings.publish({
      status: 'ready', value: { transcriptView: 'compact', modelPricing: {} }, revision: 1, writable: true,
    })
    expect(face.hooks.transcriptView.getSnapshot()).toBe('compact')
    await b.runtime.dispose()
  })

  it('mirrors the Host model-pricing table into its Settings row', async () => {
    const b = await bench()
    const row = b.runtime.slots.entries('settings.general.item')
      .find(entry => entry.options.id === 'model-pricing')!
    const face = (row.inject as unknown as () => ModelPricingRowInjected)()
    const table = { 'deepseek/chat': { inputPerMTok: 0.27, outputPerMTok: 1.1 } }

    expect(face.hooks.modelPricing.getSnapshot()).toEqual({})
    face.setModelPricing(table)
    expect(face.hooks.modelPricing.getSnapshot()).toEqual(table)
    expect(b.chatSettings.set).toHaveBeenCalledWith('modelPricing', table)

    b.chatSettings.publish({
      status: 'ready', value: { transcriptView: 'compact', modelPricing: {} }, revision: 1, writable: true,
    })
    expect(face.hooks.modelPricing.getSnapshot()).toEqual({})
    await b.runtime.dispose()
  })

  it('loads read-only checkpoint usage and exposes remote failures to the row', async () => {
    const b = await bench()
    const row = b.runtime.slots.entries('settings.general.item')
      .find(entry => entry.options.id === 'checkpoint-storage')!
    const face = (row.inject as unknown as () => { loadCheckpointUsage(): Promise<SessionCheckpointUsageValue> })()
    await expect(face.loadCheckpointUsage()).resolves.toEqual({
      available: true, blobs: 2, manifests: 1, bytesTotal: 128,
    })
    const failure = new RemoteError('gateway/bad-request', 'unavailable', {})
    b.checkpointUsage.mockResolvedValueOnce({ ok: false, error: failure })
    await expect(face.loadCheckpointUsage()).rejects.toBe(failure)
    await b.runtime.dispose()
  })

  it('connects the merge header action to preview, proposal, and approved apply remotes', async () => {
    const b = await bench()
    const row = b.runtime.slots.entries('conversation.session.header.actions')
      .find(entry => entry.options.id === 'merge-branch')!
    const face = (row.inject as unknown as () => {
      preview(id: SessionId): Promise<SessionMergePreviewValue>
      propose(request: unknown): Promise<SessionMergeProposalValue>
      applyMerge(request: unknown): Promise<void>
    })()
    await expect(face.preview(SID)).resolves.toEqual({ parentSessionId: SID, plan: b.mergePlan })
    await expect(face.propose({ childSessionId: SID, plan: b.mergePlan, context: '' })).resolves.toEqual({ proposals: [] })
    await expect(face.applyMerge({ childSessionId: SID, plan: b.mergePlan, approvedConflicts: [] })).resolves.toBeUndefined()
    const error = new RemoteError('session/merge-unavailable', 'unavailable', {})
    b.workspaceMergePreview.mockResolvedValueOnce({ ok: false, error })
    b.workspaceMergePropose.mockResolvedValueOnce({ ok: false, error })
    b.workspaceMergeApply.mockResolvedValueOnce({ ok: false, error })
    await expect(face.preview(SID)).rejects.toBe(error)
    await expect(face.propose({ childSessionId: SID, plan: b.mergePlan, context: '' })).rejects.toBe(error)
    await expect(face.applyMerge({ childSessionId: SID, plan: b.mergePlan, approvedConflicts: [] })).rejects.toBe(error)
    await b.runtime.dispose()
  })

  it('shares one Chat store while keeping it distinct from Conversation state', async () => {
    const b = await bench()
    const conversationStore = storeOf(b.runtime, 'conversation.session')
    const chatStore = storeOf(b.runtime, 'conversation.view')
    expect(storeOf(b.runtime, 'conversation.session.header')).toBe(conversationStore)
    expect(chatStore).toBeDefined()
    expect(chatStore).not.toBe(conversationStore)
    await b.runtime.dispose()
  })

  it('removes only Chat contributions when Chat unloads', async () => {
    const b = await bench()
    await b.chat.dispose()
    expect(b.runtime.slots.entries('conversation.view')).toHaveLength(0)
    expect(b.runtime.slots.spec('conversation.chat.node')).toBeUndefined()
    expect(b.runtime.slots.entries('main').map(row => row.options.key)).toEqual(['conversation'])
    expect(b.runtime.slots.entries('main.conversation')).toHaveLength(1)
    expect(b.runtime.ctx.get('uiConversation')).toBeDefined()
    await b.runtime.dispose()
  })

  it('keeps the Chat standard source total while its target enters and leaves', async () => {
    const b = await bench()
    await b.runtime.sessions.add({ id: SID }, { current: false })
    const binding = b.runtime.sessions.binding(SID)
    if (binding === undefined) throw new Error('Chat source test Session binding is unavailable')
    const resolveSource = (owner: SessionBinding): ObservableSnapshot<ChatSnapshot> => {
      const contribution = b.sourceDescriptor.resolve(owner) as {
        hooks: { chat: ObservableSnapshot<ChatSnapshot> }
      }
      return contribution.hooks.chat
    }
    const source = b.runtime.ctx.uiSession.adapter.resolve(SID)!.hooks.chat as
      ObservableSnapshot<ChatSnapshot>
    expect(resolveSource(binding)).toBe(source)
    expect(resolveSource(binding)).toBe(source)
    const listener = vi.fn()
    const off = source.subscribe(listener)

    expect(source.getSnapshot()).toBeDefined()
    await b.chat.dispose()
    expect(source.getSnapshot()).toBe(EMPTY_CHAT_SNAPSHOT)

    off()
    await b.runtime.dispose()
  })

  it('binds Turn data directly to its keyed Location source', async () => {
    const b = await bench()
    const spec = b.runtime.slots.spec('conversation.chat.node') as unknown as {
      inject: ChatNodeTurnDataInjected
    }
    let value: number | undefined = 42
    const listeners = new Set<() => void>()
    const source: ConversationLocationDataSource<number | undefined> = {
      getSnapshot: () => value,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    }
    const data = {
      get: () => value,
      source: () => source,
    } as unknown as ConversationLocationDataStore<ConversationTurnDataMap>
    const useChat = vi.fn(() => { throw new Error('Turn data must not read the Chat snapshot') })
    const useTurnData = spec.inject.hooks.turnData(
      { useChat } as unknown as Parameters<typeof spec.inject.hooks.turnData>[0],
      data,
    )
    const Probe = ({ useData }: { useData: UseChatNodeTurnData }) => (
      <output>{useData('metric') ?? 'missing'}</output>
    )
    const view = render(<Probe useData={useTurnData} />)

    expect(view.getByText('42')).toBeTruthy()
    expect(useChat).not.toHaveBeenCalled()

    act(() => {
      value = 43
      for (const listener of [...listeners]) listener()
    })
    expect(view.getByText('43')).toBeTruthy()

    view.rerender(<Probe useData={spec.inject.hooks.turnData(
      { useChat } as unknown as Parameters<typeof spec.inject.hooks.turnData>[0],
      undefined,
    )} />)
    expect(view.getByText('missing')).toBeTruthy()
    expect(useChat).not.toHaveBeenCalled()

    view.unmount()
    await b.runtime.dispose()
  })
})
