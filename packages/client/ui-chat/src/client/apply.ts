/** Register the Chat Conversation target, renderers, stats, and details surface. */
import type { Context } from '@eddym06/cordis'
import type { ImageAttachmentRef } from '@eddym06/traceagent-attachment'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type { SessionBinding } from '@eddym06/traceagent-api-session-controller/client'
import type { ObservableSnapshot } from '@eddym06/traceagent-client-store'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type {} from '@eddym06/traceagent-client-ui-input-trigger/client'
// The `file` entry of `SidebarRightResourceParamsMap`, which types `{ params: { line } }` below.
import type {} from '@eddym06/traceagent-client-ui-sidebar-documentpreview/client'
import { fileAddressFor } from '@eddym06/traceagent-util-workspace-path'
// Type-only service and declaration merges used by the apply world.
import type {} from '@eddym06/traceagent-client-locale/client'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '@eddym06/traceagent-client-ui-layout/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type {} from '@eddym06/traceagent-client-ui-settings/client'
import type {} from '@eddym06/traceagent-client-ui-workspace/client'
import type {
  ChatNodeTurnDataInjected, ChatScrollPosition, ChatViewInjected,
  TurnTailOwnerProps,
} from './contract/slots.ts'
import type { ChatSnapshot } from './contract/snapshot.ts'
import { EMPTY_CHAT_SNAPSHOT } from './contract/snapshot.ts'
import { ChatView } from './chat/ChatView.tsx'
import { registerChatNodeRenderers } from './chat/register-node-renderers.ts'
import { EditedFilesDock, type EditedFilesInjected } from './chat/EditedFilesDock.tsx'
import { browserStorage, ReviewDecisionStore, revertThroughJournal } from './chat/review-edits.ts'
import { StatsPills } from './chat/StatsPills.tsx'
import {
  isUndone, markRedone, markUndone, resetUndone, useUndoneRevision,
} from './chat/undo-state.ts'
import { registerConversationNodes } from './conversation-nodes/register.ts'
import { en, es, NS } from './locale.ts'
import { TranscriptViewRow, type TranscriptViewRowInjected } from './settings/TranscriptViewRow.tsx'
import { CheckpointStorageRow } from './settings/CheckpointStorageRow.tsx'
import { ModelPricingRow, type ModelPricingRowInjected } from './settings/ModelPricingRow.tsx'
import { MergeBranchAction } from './settings/MergeBranchAction.tsx'
import { createChatStore } from './stores.ts'
import { TranscriptViewPolicy } from './transcript-view.ts'
import { ModelPricingPolicy } from './model-pricing.ts'
import { bindModelPricing } from './chat/pricing-store.ts'
import { CHAT_SETTINGS_NAMESPACE, type ChatSettings } from '../chat-settings.ts'
import { useTurnDataValue } from './chat/use-turn-data.ts'

const CHAT_NODE_INJECT: ChatNodeTurnDataInjected = {
  hooks: {
    turnData: (_standard, data) => function useTurnData(key) {
      return useTurnDataValue(data, key)
    },
  },
}

/** Services required by the Chat target and its presentation registrations. */
export const inject = [
  'slots', 'sessions', 'uiSession', 'uiConversation', 'locale',
  'settingsScope', 'remote', 'remote.session', 'sidebarRight',
]

/**
 * Mount all Chat-owned contributions.
 * @param ctx - Client root context.
 */
export function apply(ctx: Context): void {
  const chatSources = new WeakMap<SessionBinding, ObservableSnapshot<ChatSnapshot>>()
  const chatSource = (binding: SessionBinding): ObservableSnapshot<ChatSnapshot> => {
    let source = chatSources.get(binding)
    if (source === undefined) {
      const target = ctx.uiConversation.binding(binding).target('chat')
      source = {
        getSnapshot: () => target.getSnapshot() ?? EMPTY_CHAT_SNAPSHOT,
        subscribe: listener => target.subscribe(listener),
      }
      chatSources.set(binding, source)
    }
    return source
  }
  /** Await a freshly forked session's local binding, which arrives shortly after open. */
  const waitForBinding = async (id: SessionId): Promise<SessionBinding> => {
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const bound = ctx.sessions.binding(id)
      if (bound !== undefined) return bound
      await new Promise<void>((resolve) => { setTimeout(resolve, 20) })
    }
    /* v8 ignore next -- a forked session binds well within the timeout in practice */
    throw new Error('ui-chat: forked session did not bind in time')
  }
  registerConversationNodes(ctx)
  registerChatNodeRenderers(ctx)
  ctx.uiSession.provide({
    hooks: ['chat'],
    resolve: binding => ({ hooks: { chat: chatSource(binding) } }),
  })

  ctx.effect(() => ctx.locale.register(NS, { en, es }), 'ui-chat: dictionaries')
  const t = ctx.locale.bind(NS)
  // The in-tab undo marker is Chat's, but the Trajectory view's redo also has
  // to clear it: publish the same store as a context service so that plugin
  // reaches it without importing this one.
  ctx.provide('turnUndoMarkers', {
    markUndone,
    markRedone,
    isUndone,
    useRevision: useUndoneRevision,
    reset: resetUndone,
  })
  const chatStore = createChatStore()
  const chatScrollPositions = new Map<SessionId, ChatScrollPosition>()
  const reviewStores = new Map<SessionId, ReviewDecisionStore>()
  const reviewDecisions = (sessionId: SessionId): ReviewDecisionStore => {
    let store = reviewStores.get(sessionId)
    if (store === undefined) {
      store = new ReviewDecisionStore(`ta.review.${sessionId}`, browserStorage())
      reviewStores.set(sessionId, store)
    }
    return store
  }
  const transcriptView = new TranscriptViewPolicy(
    ctx.settingsScope.bind<ChatSettings>({ namespace: CHAT_SETTINGS_NAMESPACE }),
  )
  const modelPricing = new ModelPricingPolicy(ctx.settingsScope.bind<ChatSettings>({ namespace: CHAT_SETTINGS_NAMESPACE }))
  ctx.effect(() => bindModelPricing(modelPricing.table), 'ui-chat: model pricing')

  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'transcript-view',
    order: 12,
    locale: NS,
    inject: (): TranscriptViewRowInjected => ({
      hooks: { transcriptView: transcriptView.mode },
      setTranscriptView: (mode) => { transcriptView.setMode(mode) },
    }),
  }, TranscriptViewRow))

  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'checkpoint-storage',
    order: 13,
    locale: NS,
    inject: () => ({
      loadCheckpointUsage: async () => {
        const result = await ctx.remote.session.checkpointUsage()
        if (!result.ok) throw result.error
        return result.value
      },
      loadCheckpointStorageBySession: async () => {
        const result = await ctx.remote.session.checkpointStorageBySession()
        if (!result.ok) throw result.error
        return result.value
      },
    }),
  }, CheckpointStorageRow))

  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'model-pricing',
    order: 14,
    locale: NS,
    inject: (): ModelPricingRowInjected => ({
      hooks: { modelPricing: modelPricing.table },
      setModelPricing: (pricing) => { modelPricing.setTable(pricing) },
    }),
  }, ModelPricingRow))

  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions', id: 'merge-branch', order: 14, locale: NS,
    inject: () => ({
      preview: async (childSessionId) => {
        const result = await ctx.remote.session.workspaceMergePreview({ childSessionId })
        if (!result.ok) throw result.error
        return result.value
      },
      propose: async (request) => {
        const result = await ctx.remote.session.workspaceMergePropose(request)
        if (!result.ok) throw result.error
        return result.value
      },
      applyMerge: async (request) => {
        const result = await ctx.remote.session.workspaceMergeApply(request)
        if (!result.ok) throw result.error
      },
    }),
  }, MergeBranchAction))

  ctx.slots.inject('conversation.view', () => {
    const disposeView = ctx.slots.register({
      name: 'conversation.view',
      id: 'chat',
      order: 0,
      label: () => t('view.chat'),
      locale: NS,
      children: {
        'conversation.chat.node': { kind: 'keyed', scope: 'session', inject: CHAT_NODE_INJECT },
        'conversation.message.images': { kind: 'single', scope: 'session' },
      },
      store: chatStore,
      inject: (sessionId: SessionId): ChatViewInjected => {
        const binding = ctx.sessions.binding(sessionId)
        if (binding === undefined) throw new Error(`ui-chat: unknown session "${sessionId}"`)
        const session = binding.session
        const chat = chatSource(binding)
        // One journal read serves every turn footer until another turn lands.
        let empty: { latest: number; turns: Promise<ReadonlySet<number>> } | undefined
        const emptyUndoTurns = (latest: number): Promise<ReadonlySet<number>> => {
          if (empty?.latest !== latest) {
            empty = {
              latest,
              turns: ctx.sessions.undoTimeline({ sessionId, fromTurn: 1 }).then(
                timeline => new Set(timeline.turns.filter(entry => entry.empty === true).map(entry => entry.turn)),
                // Without a readable journal every turn keeps its action; the next footer asks again.
                () => { empty = undefined; return new Set<number>() },
              ),
            }
          }
          return empty.turns
        }
        return {
          hooks: { transcriptView: transcriptView.mode },
          emptyUndoTurns,
          undoTurns: async request => await ctx.sessions.undoTurns({ ...request, sessionId: request.sessionId as SessionId }),
          keyedHooks: {
            chatNode: key => chat.getSnapshot().nodes.source(key),
            chatNodeProcess: key => chat.getSnapshot().nodes.processSource(key),
          },
          fileMentions: (owner: TurnTailOwnerProps) => ctx.get('chatFileMentions')?.forClosing(owner, sessionId),
          awayDigest: ctx.get('awayDigestCoordinator'),
          openSession: (id) => { ctx.sessions.open(id) },
          // Files open in the right Sidebar, not in a desktop application: the
          // content stays in the product, beside the conversation that produced
          // it. A relative path, or an absolute one inside the session's
          // workspace, is addressed under this session's scope,
          // `ta-resource://file/session/<id>/<path>`; an absolute path
          // elsewhere keeps its absolute spelling in the same Session's address.
          // Which tab type claims the
          // address is the Sidebar's decision, not this call site's.
          // A line travels as a navigation parameter, not as part of the
          // address: the file is one piece of content whether it is opened at
          // its top or at line 400, so the same tab is revealed and told where
          // to land.
          openFile: async (path, options) => {
            const cwd = ctx.sessions.list.getSnapshot().byId[sessionId]?.cwd
            const url = fileAddressFor(sessionId, cwd, path)
            if (options?.line === undefined) ctx.sidebarRight.openResource(url)
            else ctx.sidebarRight.openResource(url, { params: { line: options.line } })
            await Promise.resolve()
          },
          runTerminalCommand: (command) => {
            window.dispatchEvent(new CustomEvent('traceagent:terminal-dynamics:run', {
              detail: { sessionId, command },
            }))
          },
          openSkill: (name) => {
            const scope = ctx.sessions.scope(sessionId)
            if (scope === undefined) return
            ctx.get('inputTriggers')?.sessionOf(scope).openReference('skill', { ref: `/${name}` })
          },
          loadOlder: () => { void session.loadOlder() },
          loadThrough: seq => session.loadThrough(seq),
          loadImage: Object.assign(
            (attachment: ImageAttachmentRef) => ctx.uiConversation.imageUrl(sessionId, attachment),
            { peek: (attachment: ImageAttachmentRef) => ctx.uiConversation.peekImageUrl(sessionId, attachment) },
          ),
          chatScroll: {
            save: (position) => {
              if (position === null) chatScrollPositions.delete(sessionId)
              else chatScrollPositions.set(sessionId, position)
            },
            read: () => chatScrollPositions.get(sessionId) ?? null,
          },
          forkAt: (seq) => {
            const diag = globalThis as { __diagFork?: string[] }
            diag.__diagFork = [`called ${String(seq)}`]
            ctx.sessions.fork({ sessionId, atSeq: seq, increaseTitle: true })
              .then((childId) => {
                const listed = (ctx.sessions as unknown as { list: { getSnapshot(): { ids: string[]; current?: string } } }).list
                diag.__diagFork?.push(`resolved ${childId} listed=${String(listed.getSnapshot().ids.includes(childId))}`)
                ctx.sessions.open(childId)
                diag.__diagFork?.push(`opened current=${String(listed.getSnapshot().current)}`)
                setTimeout(() => { diag.__diagFork?.push(`later current=${String(listed.getSnapshot().current)}`) }, 1500)
              })
              .catch((error: unknown) => {
                // TEMPORARY scratch-branch diagnostic (never in a PR).
                ;(globalThis as { __diagForkError?: string }).__diagForkError = String(error)
              })
          },
          resubmit: async (turn, text, options) => {
            if (text.trim() === '') return
            const content = [{ type: 'text' as const, text }]
            if (options?.branch === true) {
              // An isolated turn has its own copy of the files, so it runs again in a branch of it.
              const childId = await ctx.sessions.fork({ sessionId, rewindTurn: turn, increaseTitle: true })
              ctx.sessions.open(childId)
              const child = await waitForBinding(childId)
              await child.session.prompt(content, 'queue')
              return
            }
            // The same Session runs the turn again; the Host drops it and every later one first.
            const result = await session.prompt(content, 'queue', undefined, undefined, {
              turn,
              ...options?.keepFiles === true ? { keepFiles: true } : {},
            })
            if (!result.ok) throw new Error(result.error.message)
          },
        }
      },
    }, ChatView)
    return disposeView
  })

  ctx.slots.inject('conversation.input.dock', () =>
    ctx.slots.register({
      name: 'conversation.input.dock', id: 'edited-files', order: 50, locale: NS,
      inject: (sessionId: SessionId): EditedFilesInjected => ({
        decisions: reviewDecisions(sessionId),
        revert: async (turn, paths) => {
          const result = await ctx.remote.session.revertFiles({ sessionId, turn, paths: [...paths] })
          // A Turn that ran in place has no checkpoint; its journal still holds the prior content.
          if (!result.ok) {
            return await revertThroughJournal(
              async request => await ctx.sessions.undoTurns({ ...request, sessionId }),
              sessionId, turn, paths,
            )
          }
          return {
            reverted: result.value.reverted,
            failed: result.value.failed.map(failure => ({ path: failure.path, reason: 'failed' as const })),
          }
        },
      }),
    }, EditedFilesDock))

  ctx.slots.inject('conversation.composer.dock', () =>
    ctx.slots.register({
      name: 'conversation.composer.dock', id: 'stats', order: 0, locale: NS,
    }, StatsPills))
}
