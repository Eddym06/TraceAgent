// @vitest-environment jsdom
/** Chat inject factories exercised over independently mounted Conversation and Chat plugins. */
import { describe, expect, it, vi } from 'vitest'
import { AttachmentId } from '@eddym06/traceagent-attachment'
import type { ISession } from '@eddym06/traceagent-api-session-controller/client'
import { LocaleRuntime } from '@eddym06/traceagent-client-locale/client'
import {
  SlotTestRuntime, TestRemote, stubSettingsScope, usePinnedBrowserLanguages,
} from '@eddym06/traceagent-client-test-runtime'
import type { SessionBehaviorOverrides } from '@eddym06/traceagent-client-test-runtime'
import type { ClientRemote } from '@eddym06/traceagent-api-remotes/client'
import {
  apply as applyConversation, inject as injectConversation,
} from '@eddym06/traceagent-client-ui-conversation/client'
import {
  apply as applyChat, inject as injectChat, type ChatViewInjected,
} from '@eddym06/traceagent-client-ui-chat/client'
import type { EditedFilesInjected } from '../src/client/chat/EditedFilesDock.tsx'
import { SessionSeq, type SessionId } from '@eddym06/traceagent-session/types'
import type { WorkspaceId } from '@eddym06/traceagent-workspace/types'
import { createChatStore } from '../src/client/stores.ts'

usePinnedBrowserLanguages('en-US')

const ROOT = 'root-1' as SessionId
const ATTACHMENT = {
  attachmentId: AttachmentId('image-1'),
  mediaType: 'image/png',
  bytes: 1,
  width: 1,
  height: 1,
} as const

type ChatInstance = ReturnType<ReturnType<typeof createChatStore>['create']>
type ChatActions = ChatInstance['actions']

function sessionFakeFor() {
  return {
    loadOlder: vi.fn<ISession['loadOlder']>(() => Promise.resolve()),
    loadThrough: vi.fn<ISession['loadThrough']>(() => Promise.resolve()),
    readAttachment: vi.fn<ISession['readAttachment']>(() => Promise.resolve({
      ok: true,
      value: { attachment: ATTACHMENT, data: Uint8Array.of(1) },
    })),
    prompt: vi.fn<ISession['prompt']>(() => Promise.resolve({ ok: true, value: { accepted: true } })),
    cancel: vi.fn<ISession['cancel']>(() => Promise.resolve({ ok: true, value: { accepted: true } })),
  } satisfies SessionBehaviorOverrides
}

async function bench() {
  const runtime = await SlotTestRuntime.create()
  runtime.ctx.provide('settingsScope', { bind: () => stubSettingsScope().scope } as never)
  const layout = { closeRightbar: vi.fn(), openRightbar: vi.fn() }
  runtime.ctx.provide('layout', layout as never)
  const sidebarRight = { openResource: vi.fn<(address: string) => void>() }
  runtime.ctx.provide('sidebarRight', sidebarRight as never)
  const openWorkspacePath = vi.fn<ClientRemote['session']['openWorkspacePath']>(
    () => Promise.resolve({ ok: true, value: { opened: true } }),
  )
  const revertFiles = vi.fn<ClientRemote['session']['revertFiles']>(
    () => Promise.resolve({ ok: true, value: { reverted: ['a.ts'], failed: [{ path: 'b.ts', reason: 'write-failed' }] } }),
  )
  new TestRemote(runtime.ctx, { session: { openWorkspacePath, revertFiles } })
  runtime.ctx.provide('uiWorkspace', {
    openWorkspace: vi.fn(async (_workspaceId: WorkspaceId, beforeOpen: (id: SessionId) => void) => {
      beforeOpen(ROOT)
      runtime.sessions.open(ROOT)
    }),
    openSession: (id: SessionId) => { runtime.sessions.open(id) },
  } as never)
  const session = sessionFakeFor()
  await runtime.sessions.add({
    id: ROOT,
    summary: { title: 'R', displayTitle: 'R', cwd: '/proj' },
    session,
  }, { current: false })
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.root.declare({
    'main': { kind: 'keyed', scope: 'root' },
  }, (_props: { renderSlot?: unknown }) => null)
  await runtime.mount({ inject: [...injectConversation], apply: applyConversation })
  await runtime.mount({ inject: [...injectChat], apply: applyChat })
  runtime.renderRoot()

  const chatViewApi = (id: SessionId) => {
    const entry = runtime.slots.entries('conversation.view')[0]!
    const instance = runtime.storeOf('conversation.view', id) as ChatInstance
    const injected = (entry.inject as unknown as (
      sessionId: SessionId,
      actions: ChatActions,
    ) => ChatViewInjected)(id, instance.actions)
    return { instance, injected }
  }
  return { runtime, layout, openWorkspacePath, revertFiles, sidebarRight, session, chatViewApi }
}

describe('Chat inject API', () => {
  it('runs a turn again by rewinding the same Session', async () => {
    const b = await bench()
    const { injected } = b.chatViewApi(ROOT)
    await injected.resubmit?.(1, '   ')
    expect(b.session.prompt).not.toHaveBeenCalled()

    await injected.resubmit?.(2, 'revised prompt')
    expect(b.session.prompt).toHaveBeenCalledWith(
      [{ type: 'text', text: 'revised prompt' }], 'queue', undefined, undefined, { turn: 2 })
    await injected.resubmit?.(2, 'again', { keepFiles: true })
    expect(b.session.prompt).toHaveBeenLastCalledWith(
      [{ type: 'text', text: 'again' }], 'queue', undefined, undefined, { turn: 2, keepFiles: true })
    expect(b.runtime.sessions.calls.some(call => call.method === 'fork')).toBe(false)
    await b.runtime.dispose()
  })

  it('reports a refused rewind to the caller', async () => {
    const b = await bench()
    const { injected } = b.chatViewApi(ROOT)
    b.session.prompt.mockResolvedValueOnce({ ok: false, error: { message: 'the agent is busy' } } as never)
    await expect(injected.resubmit?.(1, 'revised')).rejects.toThrow('the agent is busy')
    await b.runtime.dispose()
  })

  it('branches an isolated turn and waits for the child binding before sending', async () => {
    const b = await bench()
    const { injected } = b.chatViewApi(ROOT)
    const originalBinding = b.runtime.sessions.binding.bind(b.runtime.sessions)
    let bindingAttempts = 0
    let ready = false
    vi.spyOn(b.runtime.sessions, 'binding').mockImplementation((id) => {
      bindingAttempts += 1
      return ready ? originalBinding(id) : undefined
    })
    const done = injected.resubmit?.(2, 'isolated prompt', { branch: true })
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    ready = true
    await done
    expect(b.runtime.sessions.calls).toContainEqual({
      method: 'fork', args: [{ sessionId: ROOT, rewindTurn: 2, increaseTitle: true }],
    })
    expect(b.session.prompt).toHaveBeenCalledWith([{ type: 'text', text: 'isolated prompt' }], 'queue')
    expect(bindingAttempts).toBeGreaterThan(2)
    await b.runtime.dispose()
  })

  it('loads older history and forks through the Session Controller', async () => {
    const b = await bench()
    const { injected } = b.chatViewApi(ROOT)
    injected.loadOlder()
    expect(b.session.loadOlder).toHaveBeenCalledOnce()

    void injected.loadThrough(SessionSeq(42))
    expect(b.session.loadThrough).toHaveBeenCalledWith(42)

    injected.forkAt(17)
    await vi.waitFor(() => {
      expect(b.runtime.sessions.calls).toContainEqual({ method: 'open', args: [ROOT] })
    })
    expect(b.runtime.sessions.calls).toContainEqual({
      method: 'fork', args: [{ sessionId: ROOT, atSeq: 17, increaseTitle: true }],
    })

    const fork = vi.spyOn(b.runtime.sessions, 'fork').mockRejectedValueOnce(new Error('fork failed'))
    injected.forkAt(18)
    await vi.waitFor(() => {
      expect(fork).toHaveBeenCalledWith({ sessionId: ROOT, atSeq: 18, increaseTitle: true })
    })
    await b.runtime.dispose()
  })

  it('addresses file paths under the Session\'s scope and opens them in the right Sidebar', async () => {
    const b = await bench()
    const { injected } = b.chatViewApi(ROOT)
    await injected.openFile('src/a.ts')
    // Files stay in the product: a relative path is handed to the Sidebar as an
    // address under this session's scope, not to a desktop opener.
    expect(b.sidebarRight.openResource).toHaveBeenCalledWith('ta-resource://file/session/root-1/src/a.ts')
    expect(b.openWorkspacePath).not.toHaveBeenCalled()

    // An absolute path inside the session's workspace is the same session-relative address.
    await injected.openFile('/proj/src/a.ts')
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('ta-resource://file/session/root-1/src/a.ts')

    // A name a URL would otherwise mangle survives the round trip.
    await injected.openFile('src/a b#c.ts')
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('ta-resource://file/session/root-1/src/a%20b%23c.ts')

    // A line travels as the `file` type's navigation parameter, not in the address.
    await injected.openFile('src/a.ts', { line: 7 })
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('ta-resource://file/session/root-1/src/a.ts', { params: { line: 7 } })
    await b.runtime.dispose()
  })

  it('routes sent skill previews through the viewed Session source and tolerates an absent provider', async () => {
    const b = await bench()
    const { injected } = b.chatViewApi(ROOT)
    injected.openSkill('review')
    const openReference = vi.fn(() => true)
    const sessionOf = vi.fn(() => ({ openReference }))
    b.runtime.ctx.provide('inputTriggers', { sessionOf } as never)
    injected.openSkill('review')
    expect(sessionOf).toHaveBeenCalledWith(b.runtime.sessions.scope(ROOT))
    expect(openReference).toHaveBeenCalledWith('skill', { ref: '/review' })
    vi.spyOn(b.runtime.sessions, 'scope').mockReturnValueOnce(undefined)
    injected.openSkill('review')
    expect(openReference).toHaveBeenCalledTimes(1)
    await b.runtime.dispose()
  })

  it('keeps a relative path under the Session without a cwd, and addresses a path outside the workspace absolutely', async () => {
    const b = await bench()
    const NO_CWD = 'root-2' as SessionId
    await b.runtime.sessions.add({
      id: NO_CWD,
      summary: { title: 'N', displayTitle: 'N' },
      session: sessionFakeFor(),
    }, { current: false })
    const { injected } = b.chatViewApi(NO_CWD)
    // The Host resolves the relative path against the root it holds for the
    // Session; the Client need not know it.
    await injected.openFile('src/a.ts')
    expect(b.sidebarRight.openResource).toHaveBeenCalledWith('ta-resource://file/session/root-2/src/a.ts')
    // An absolute path outside every known root still names its Session.
    await injected.openFile('/abs/a.ts')
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('ta-resource://file/session/root-2//abs/a.ts')
    await b.runtime.dispose()
  })

  it('fails loud when a Chat View inject resolves no Session', async () => {
    const b = await bench()
    const entry = b.runtime.slots.entries('conversation.view')[0]!
    const injectView = entry.inject as unknown as (
      sessionId: SessionId,
      actions: ChatActions,
    ) => ChatViewInjected
    expect(() => injectView('never-listed' as SessionId, {} as ChatActions))
      .toThrow(/unknown session/)
    await b.runtime.dispose()
  })

  it('wires the edited-files dock to the revert Remote and one decision store per Session', async () => {
    const b = await bench()
    const entry = b.runtime.slots.entries('conversation.input.dock').find(candidate => (candidate.options as { id?: string }).id === 'edited-files')!
    const injectDock = entry.inject as unknown as (sessionId: SessionId) => EditedFilesInjected
    const dock = injectDock(ROOT)
    expect(injectDock(ROOT).decisions).toBe(dock.decisions)

    await expect(dock.revert(2, ['a.ts', 'b.ts'])).resolves.toEqual({
      reverted: ['a.ts'], failed: [{ path: 'b.ts', reason: 'failed' }],
    })
    expect(b.revertFiles).toHaveBeenCalledWith({ sessionId: ROOT, turn: 2, paths: ['a.ts', 'b.ts'] })

    b.revertFiles.mockResolvedValueOnce({ ok: false, error: { code: 'session/revert-unavailable' } } as never)
    await expect(dock.revert(2, ['a.ts'])).resolves.toEqual({
      reverted: [], failed: [{ path: 'a.ts', reason: 'unavailable' }],
    })
    await b.runtime.dispose()
  })

  it('owns image loading, scroll memory, and optional closing-file mentions', async () => {
    const b = await bench()
    const { injected } = b.chatViewApi(ROOT)
    expect(injected.keyedHooks.chatNode('unknown').getSnapshot()).toBeUndefined()
    expect(injected.keyedHooks.chatNodeProcess('unknown').getSnapshot()).toBeUndefined()
    const owner = {} as never

    expect(injected.fileMentions(owner)).toBeUndefined()
    const mentions = { resolve: vi.fn() } as never
    const forClosing = vi.fn(() => mentions)
    b.runtime.ctx.provide('chatFileMentions', { forClosing } as never)
    expect(injected.fileMentions(owner)).toBe(mentions)
    expect(forClosing).toHaveBeenCalledWith(owner, ROOT)

    expect(injected.chatScroll.read()).toBeNull()
    const position = { anchorKey: 'node-1', anchorTop: 4, scrollTop: 12 }
    injected.chatScroll.save(position)
    expect(injected.chatScroll.read()).toEqual(position)
    injected.chatScroll.save(null)
    expect(injected.chatScroll.read()).toBeNull()

    const loaded = await injected.loadImage(ATTACHMENT)
    expect(loaded).toEqual(expect.any(String))
    expect(b.session.readAttachment).toHaveBeenCalledWith(ATTACHMENT.attachmentId)
    expect(injected.loadImage.peek?.(ATTACHMENT)).toBe(loaded)
    await b.runtime.dispose()
  })

  it('wires the Conversation away-digest coordinator and openSession into ChatViewInjected', async () => {
    const b = await bench()
    const OTHER = 'other-session' as SessionId
    await b.runtime.sessions.add({
      id: OTHER,
      summary: { title: 'O', displayTitle: 'O' },
      session: sessionFakeFor(),
    }, { current: false })
    const { injected } = b.chatViewApi(ROOT)
    expect(injected.awayDigest).toBe(b.runtime.ctx.get('awayDigestCoordinator'))
    injected.awayDigest?.setSessionDigestActive(ROOT, true)
    expect(b.runtime.ctx.get('awayDigestCoordinator')?.state.getSnapshot().activeSessionId).toBe(ROOT)
    injected.openSession?.(OTHER)
    expect(b.runtime.sessions.list.getSnapshot().current).toBe(OTHER)
    await b.runtime.dispose()
  })
})
