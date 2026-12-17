/**
 * Registration: the settings section and the composer's mode menu come from
 * one apply, and each defers until the slot it fills has been declared. A pushed settings change refreshes the surfaces
 * that are already showing, so a default set from one converges the other.
 */

import { Context } from '@eddym06/cordis'
import { describe, expect, it, vi } from 'vitest'
import { resolveSlotLabel } from '@eddym06/traceagent-client-ui-slots'
import { SlotRegistry } from '@eddym06/traceagent-client-ui-renderer/client'
import { LocaleRuntime } from '@eddym06/traceagent-client-locale/client'
import { RemoteError, TestRemote } from '@eddym06/traceagent-client-test-runtime'
import { SessionId } from '@eddym06/traceagent-session'
import { apply as settingsApply, inject as settingsInject } from '@eddym06/traceagent-client-ui-settings/client'
import { apply, inject } from '@eddym06/traceagent-client-ui-agent-preset/client'
import { AgentPresetSection } from '../src/client/AgentPresetSection.tsx'
import type { AgentPresetSectionInjected } from '../src/client/AgentPresetSection.tsx'
import { ModeSelect } from '../src/client/ModeSelect.tsx'
import type { ModeSelectInjected } from '../src/client/ModeSelect.tsx'
import { AgentPresetSeatController } from '../src/client/seat-store.ts'
import { apply as hostApply } from '../src/index.ts'

// These specs assert the shipped Chinese copy. The lane has no jsdom `window`,
// so browser-language detection never runs and a fresh LocaleRuntime opens on
// FALLBACK_LOCALE (en); each bench stages en explicitly on the locale instead.

const ROSTER_ONE = {
  ok: true as const,
  value: {
    presets: [{ id: 'agent', trust: 'system', isDefault: true }],
    authorable: true,
    modeSelectionEnabled: true,
  },
}

/** The roster after this browser copied one preset of its own. */
const ROSTER_AUTHORED = {
  ok: true as const,
  value: {
    presets: [
      { id: 'agent', trust: 'system', isDefault: true },
      { id: 'mine', trust: 'user', isDefault: false },
    ],
    authorable: true,
    modeSelectionEnabled: true,
  },
}

/** The same roster with a second preset carrying the default. */
const ROSTER_MOVED = {
  ok: true as const,
  value: {
    presets: [
      { id: 'agent', trust: 'system', isDefault: false },
      { id: 'plan', trust: 'system', isDefault: true },
    ],
    authorable: true,
    modeSelectionEnabled: true,
  },
}

/** The deployment after reconnect, with mode selection disabled. */
const ROSTER_HIDDEN = {
  ok: true as const,
  value: {
    presets: [{ id: 'agent', trust: 'system', isDefault: true }],
    authorable: true,
    modeSelectionEnabled: false,
  },
}

async function bench(options: {
  failSettingsUpdate?: boolean
} = {}) {
  const ctx = new Context()
  // The host's answer, mutable so a spec can move the default the way the
  // settings surface does and watch who re-reads it.
  let ROSTER: typeof ROSTER_ONE | typeof ROSTER_MOVED | typeof ROSTER_AUTHORED | typeof ROSTER_HIDDEN = ROSTER_ONE
  const moveDefault = (): void => { ROSTER = ROSTER_MOVED }
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('en')
  ctx.provide('locale', locale)
  const calls: string[] = []
  let savedDefault = 'agent'
  let selectionEnabled = true
  // The row reads `describe` to learn whether this browser may write at all,
  // and its default write is the one op this spec records.
  const settings = {
    canOpenAgentPresetDirectory: () => Promise.resolve({ ok: true as const, value: true }),
    describe: () => Promise.resolve({
      ok: true as const,
      value: { writable: true, hasDocument: true, namespaces: [] },
    }),
    update: (_ns: string, patch: { default?: unknown; modeSelectionEnabled?: unknown }) => {
      calls.push(`settings:${JSON.stringify(patch)}`)
      if (options.failSettingsUpdate === true) {
        return Promise.resolve({
          ok: false as const,
          error: new RemoteError('gateway/internal', 'settings write disconnected', {}),
        })
      }
      if (typeof patch.default === 'string') {
        savedDefault = patch.default
      }
      if (typeof patch.modeSelectionEnabled === 'boolean') {
        selectionEnabled = patch.modeSelectionEnabled
      }
      ROSTER = !selectionEnabled
        ? ROSTER_HIDDEN
        : savedDefault === 'plan' ? ROSTER_MOVED : ROSTER_ONE
      return Promise.resolve({ ok: true as const, value: {} })
    },
    openAgentPresetDirectory: (agentPreset: string) => {
      calls.push(`openAgentPresetDirectory:${agentPreset}`)
      return Promise.resolve({ ok: true as const, value: { opened: true as const } })
    },
  }
  const remote = new TestRemote(ctx, { settings })
  // The roster and the switch are the AgentPresets Remote namespace; the
  // shared double carries no generated namespaces, so this spec stages its
  // own. Registered twice on purpose: the nested key satisfies the plugin's
  // `inject`, and the property is what `ctx.remote.agentPresets` reads,
  // because the double is a plain provided object rather than a Service.
  const agentPresets = {
    list: () => { calls.push('list'); return Promise.resolve(ROSTER) },
    read: () => Promise.resolve({
      ok: true as const,
      value: { agentPreset: 'agent', trust: 'system', content: '' },
    }),
    copy: (_from: string, id: string) => {
      calls.push(`copy:${id}`)
      // The host's roster now contains it, which is the whole point of the
      // copy and what every surface must converge on.
      ROSTER = ROSTER_AUTHORED
      return Promise.resolve({ ok: true as const, value: undefined })
    },
    deletePreset: () => Promise.resolve({ ok: true as const, value: undefined }),
    select: (_agentId: SessionId, agentPreset: string) => {
      calls.push(`select:${agentPreset}`)
      if (agentPreset === 'locked') {
        return Promise.resolve({
          ok: false as const,
          error: new RemoteError('agent-preset/invalid', 'Agent preset locked', { agentPreset: 'locked', reason: 'already started' }),
        })
      }
      if (agentPreset === 'refused') {
        return Promise.resolve({ ok: false as const, error: new RemoteError('gateway/bad-request', 'refused by host', {}) })
      }
      return Promise.resolve({ ok: true as const, value: agentPreset })
    },
    setAccess: (_agentId: SessionId, mode: string, access: string) => {
      calls.push(`setAccess:${mode}:${access}`)
      return Promise.resolve(access === 'nope'
        ? { ok: false as const, error: new RemoteError('gateway/bad-request', 'unknown access', {}) }
        : { ok: true as const, value: undefined })
    },
  }
  ctx.provide('remote.agentPresets', agentPresets as never)
  Object.assign(remote, { agentPresets })
  await ctx.plugin({ inject: [...settingsInject], apply: settingsApply }).await()
  return { ctx, slots: ctx.get('slots') as SlotRegistry, calls, moveDefault, remote }
}

function declareRoot(slots: SlotRegistry): () => void {
  return slots.register({
    name: 'root',
    children: {
      'settings.general.item': { kind: 'list', scope: 'root' },
      'settings.section': { kind: 'list', scope: 'root' },
      conversation: { kind: 'single', scope: 'root' },
    },
  } as never, () => null)
}

/** The conversation's own declarations, which the mode menu waits for. */
function declareConversation(slots: SlotRegistry): () => void {
  return slots.register({
    name: 'conversation',
    children: {
      'conversation.session.header.actions': { kind: 'list', scope: 'session' },
      'conversation.input.left': { kind: 'list', scope: 'session' },
    },
  } as never, () => null)
}

/** A Workspace UI double recording new-session starts. */
function uiWorkspaceDouble() {
  const starts: unknown[] = []
  return {
    starts,
    startSession: (workspaceId?: unknown) => { starts.push(workspaceId ?? null) },
  }
}

/** A sessions double whose list can be moved and whose changes are pushed. */
function sessionsDouble(state: {
  current?: string
  byId: Record<string, {
    id: string
    blank: boolean
    projectionValues?: { agentPreset?: string | null }
  }>
}) {
  const listeners = new Set<() => void>()
  return {
    list: {
      getSnapshot: () => state,
      subscribe: (fn: () => void) => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
    },
    /** Push a list change the way the runtime's store does. */
    notify: () => { for (const fn of listeners) fn() },
  }
}

describe('ui-agent-preset apply', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('declares the services it uses', () => {
    expect(inject).toEqual([
      'slots', 'locale', 'remote', 'remote.agentPresets', 'remote.settings',
    ])
  })

  it('registers the settings section and no General row', async () => {
    const { ctx, slots } = await bench()
    declareRoot(slots)

    await ctx.plugin({ inject: [...inject], apply }).await()

    // The default preset is edited in the section, where the roster is
    // visible; a General row would duplicate the same settings field.
    expect(slots.entries('settings.general.item')).toHaveLength(0)
    const section = slots.entries('settings.section')[0]!
    expect(section.component).toBe(AgentPresetSection)
    expect(section.options).toMatchObject({ id: 'agent-presets', order: 20 })
    // The nav label is a locale-following thunk; owners resolve it at read time.
    expect(resolveSlotLabel(section.options.label)).toBe('Agent presets')
  })

  it('registers into a declaration that arrives after apply', async () => {
    const { ctx, slots } = await bench()
    await ctx.plugin({ inject: [...inject], apply }).await()

    declareRoot(slots)

    await vi.waitFor(() => { expect(slots.entries('settings.section')).toHaveLength(1) })
  })

  it('hands the section its own store and default write', async () => {
    const { ctx, slots } = await bench()
    declareRoot(slots)
    await ctx.plugin({ inject: [...inject], apply }).await()

    const section = (slots.entries('settings.section')[0]!.inject as unknown as () => AgentPresetSectionInjected)()

    await section.load()
    await section.makeDefault('agent')
    expect(section.hooks.agentPresetSection.getSnapshot().rows)
      .toEqual([{ id: 'agent', trust: 'system', isDefault: true }])
  })

  it('routes the section actions to one controller', async () => {
    const { ctx, slots, calls } = await bench()
    declareRoot(slots)
    await ctx.plugin({ inject: [...inject], apply }).await()
    const section = (slots.entries('settings.section')[0]!.inject as unknown as () => AgentPresetSectionInjected)()

    await section.load()
    section.beginCopy('agent')
    section.cancelCopy()
    section.beginCopy('agent')
    section.setCopyId('mine')
    section.setCopyName('我的模式')
    await section.confirmCopy()
    await section.view('agent')
    section.closeView()
    section.confirmDelete('mine')
    await Promise.all([section.openLocation('mine'), section.remove()])

    // One controller behind every action: the copy the dialog named is the
    // one the roster re-read reflects, and the delete the section confirmed
    // is the one its remove() sees.
    expect(calls).toContain('copy:mine')
    expect(calls.filter(call => call === 'openAgentPresetDirectory:mine').length).toBeGreaterThan(0)
    expect(section.hooks.agentPresetSection.getSnapshot().rows).toHaveLength(2)
  })

  it('refreshes a showing surface when its namespace changes, and ignores others', async () => {
    const { ctx, slots, calls, remote } = await bench()
    declareRoot(slots)
    await ctx.plugin({ inject: [...inject], apply }).await()
    const section = (slots.entries('settings.section')[0]!.inject as unknown as () => AgentPresetSectionInjected)()
    await section.load()
    const before = calls.length

    remote.emit('settings/document-updated', ['agent-presets', 1])
    await vi.waitFor(() => { expect(calls.length).toBe(before + 2) })
    const afterRelevant = calls.length

    remote.emit('settings/document-updated', ['llm-deepseek', 1])
    await Promise.resolve()

    // Both surfaces re-read on their own namespace; an unrelated one moves
    // neither, so this rules out a blanket refresh on every settings write.
    expect(calls.length).toBe(afterRelevant)
  })

  it('re-reads both surfaces when the connection comes back', async () => {
    const { ctx, slots, calls } = await bench()
    declareRoot(slots)
    const conversation = declareConversation(slots)
    ctx.provide('conversation', {} as never)
    ctx.provide('sessions', sessionsDouble({ byId: {} }) as never)
    ctx.provide('uiWorkspace', uiWorkspaceDouble() as never)
    await ctx.plugin({ inject: [...inject], apply }).await()
    const section = (slots.entries('settings.section')[0]!.inject as unknown as () => AgentPresetSectionInjected)()
    await section.load()
    const before = calls.length

    ctx.emit('connection/reset')

    // A reconnect can land on a host whose roster changed under the browser.
    await vi.waitFor(() => { expect(calls.length).toBe(before + 3) })
    conversation()
  })

  it('leaves the section alone until it has been opened once', async () => {
    const { ctx, slots, calls, remote } = await bench()
    declareRoot(slots)
    await ctx.plugin({ inject: [...inject], apply }).await()
    const before = calls.length

    remote.emit('settings/document-updated', ['agent-presets', 1])
    await vi.waitFor(() => { expect(calls.length).toBeGreaterThan(before) })

    // Only the header label's roster reloads: a section nobody opened has
    // nothing to converge, and reading the roster for it would be wasted.
    expect(calls.length - before).toBe(1)
  })

  it('registers the composer mode menu, fills neither the hero nor the header, and drops it on disposal', async () => {
    const { ctx, slots } = await bench()
    declareRoot(slots)
    const conversation = declareConversation(slots)
    ctx.provide('conversation', {} as never)
    ctx.provide('sessions', sessionsDouble({ byId: {} }) as never)
    ctx.provide('uiWorkspace', uiWorkspaceDouble() as never)
    const fiber = ctx.plugin({ inject: [...inject, 'conversation', 'sessions', 'uiWorkspace'], apply })
    await fiber.await()

    // The mode and its access live in the composer alone now.
    expect(slots.entries('conversation.session.header.actions')).toHaveLength(0)
    const modes = slots.entries('conversation.input.left')[0]!
    expect(modes.component).toBe(ModeSelect)
    expect(modes.options).toMatchObject({ id: 'agent-mode' })
    await fiber.dispose()
    expect(slots.entries('conversation.input.left')).toHaveLength(0)
    expect(slots.entries('settings.section')).toHaveLength(0)
    conversation()
  })

  it('re-reads the next-session fallback when the default changes on the settings surface', async () => {
    const { ctx, slots, calls, remote } = await bench()
    declareRoot(slots)
    const conversation = declareConversation(slots)
    ctx.provide('conversation', {} as never)
    ctx.provide('sessions', sessionsDouble({ byId: {} }) as never)
    ctx.provide('uiWorkspace', uiWorkspaceDouble() as never)
    await ctx.plugin({ inject: [...inject, 'conversation', 'sessions', 'uiWorkspace'], apply }).await()
    const before = calls.filter(call => call === 'list').length

    remote.emit('settings/document-updated', ['llm-deepseek', 1])
    await Promise.resolve()
    expect(calls.filter(call => call === 'list')).toHaveLength(before)

    // The mode menu's roster and the next-session stage both re-read.
    remote.emit('settings/document-updated', ['agent-presets', 1])
    await vi.waitFor(() => { expect(calls.filter(call => call === 'list')).toHaveLength(before + 2) })
    conversation()
  })

  it('aligns Settings defaults with the current blank Session, never a running one', async () => {
    const { ctx, slots, calls } = await bench()
    declareRoot(slots)
    const conversation = declareConversation(slots)
    ctx.provide('conversation', {} as never)
    const sessionState = {
      current: 's1',
      byId: {
        s1: { id: 's1', blank: true, projectionValues: { agentPreset: 'agent' } },
      },
    }
    const sessions = sessionsDouble(sessionState)
    ctx.provide('sessions', sessions as never)
    ctx.provide('uiWorkspace', uiWorkspaceDouble() as never)
    await ctx.plugin({ inject: [...inject, 'conversation', 'sessions', 'uiWorkspace'], apply }).await()
    const section = (slots.entries('settings.section')[0]!
      .inject as unknown as () => AgentPresetSectionInjected)()
    await section.load()

    await section.makeDefault('plan')
    expect(calls.filter(call => call.startsWith('select:'))).toEqual(['select:plan'])
    sessionState.byId.s1.projectionValues.agentPreset = 'plan'

    await section.setPickerVisible(false)
    expect(calls.filter(call => call.startsWith('select:'))).toEqual([
      'select:plan', 'select:agent',
    ])
    expect(section.hooks.agentPresetSection.getSnapshot().showPicker).toBe(false)
    sessionState.byId.s1.projectionValues.agentPreset = 'agent'

    await section.setPickerVisible(true)
    expect(calls.filter(call => call.startsWith('select:'))).toEqual([
      'select:plan', 'select:agent', 'select:plan',
    ])
    expect(section.hooks.agentPresetSection.getSnapshot().showPicker).toBe(true)
    sessionState.byId.s1.projectionValues.agentPreset = 'plan'

    sessionState.byId.s1.blank = false
    await section.makeDefault('agent')
    expect(calls.filter(call => call.startsWith('select:'))).toEqual([
      'select:plan', 'select:agent', 'select:plan',
    ])
    conversation()
  })

  it('reloads Host truth after a picker-policy save failure', async () => {
    const { ctx, slots, calls } = await bench({ failSettingsUpdate: true })
    declareRoot(slots)
    await ctx.plugin({ inject: [...inject], apply }).await()
    const section = (slots.entries('settings.section')[0]!
      .inject as unknown as () => AgentPresetSectionInjected)()
    await section.load()
    expect(section.hooks.agentPresetSection.getSnapshot().showPicker).toBe(true)

    await section.setPickerVisible(false)

    expect(calls.filter(call => call === 'list')).toHaveLength(2)
    expect(section.hooks.agentPresetSection.getSnapshot()).toMatchObject({
      showPicker: true, policySaving: false, error: 'settings write disconnected',
    })
  })

  it('re-reads the roster everywhere after a preset is authored', async () => {
    const { ctx, slots, calls } = await bench()
    declareRoot(slots)
    const conversation = declareConversation(slots)
    ctx.provide('conversation', {} as never)
    ctx.provide('sessions', sessionsDouble({ byId: {} }) as never)
    ctx.provide('uiWorkspace', uiWorkspaceDouble() as never)
    await ctx.plugin({ inject: [...inject, 'conversation', 'sessions', 'uiWorkspace'], apply }).await()
    const modes = (slots.entries('conversation.input.left')[0]!.inject as unknown as () => ModeSelectInjected)()

    const section = (slots.entries('settings.section')[0]!.inject as unknown as () => AgentPresetSectionInjected)()
    await section.load()
    section.beginCopy('agent')
    section.setCopyId('mine')
    section.setCopyName('Mine')
    const before = calls.filter(call => call === 'list').length
    await section.confirmCopy()

    // Authoring copies a directory rather than writing a setting, so nothing
    // on the wire announces it: the section, the mode menu and the stage all
    // read the roster again, and the menu offers the new preset.
    await vi.waitFor(() => { expect(calls.filter(call => call === 'list').length).toBeGreaterThanOrEqual(before + 3) })
    await vi.waitFor(() => {
      expect(modes.hooks.agentPresets.getSnapshot().options.map(option => option.id)).toEqual(['agent', 'mine'])
    })
    conversation()
  })

  it('routes the mode menu to the roster, the switch, the access write and the session command', async () => {
    const { ctx, slots, calls } = await bench()
    declareRoot(slots)
    declareConversation(slots)
    ctx.provide('conversation', {} as never)
    const commands: string[] = []
    const sessions = Object.assign(sessionsDouble({ byId: {} }), {
      binding: (id: string) => id === 'gone' ? undefined : {
        session: {
          command: (line: string) => {
            commands.push(line)
            return Promise.resolve(line === '/limits broken'
              ? { ok: false as const, error: new RemoteError('gateway/internal', 'down', {}) }
              : { ok: true as const, value: { matched: line !== '/nope' } })
          },
        },
      },
    })
    ctx.provide('sessions', sessions as never)
    ctx.provide('uiWorkspace', uiWorkspaceDouble() as never)
    await ctx.plugin({ inject: [...inject, 'conversation', 'sessions', 'uiWorkspace'], apply }).await()
    const modes = (slots.entries('conversation.input.left')[0]!.inject as unknown as () => ModeSelectInjected)()

    await modes.load()
    expect(modes.hooks.agentPresets.getSnapshot().options).toEqual([{ id: 'agent', trust: 'system' }])

    expect(await modes.select('s1', 'plan')).toBeUndefined()
    expect(await modes.select('s1', 'locked')).toBe('already started')
    expect(await modes.select('s1', 'refused')).toBe('refused by host')
    expect(calls).toContain('select:plan')

    expect(await modes.setAccess('s1', 'agent', 'semi-access')).toBeUndefined()
    expect(calls).toContain('setAccess:agent:semi-access')
    expect(await modes.setAccess('s1', 'agent', 'nope')).toBe('unknown access')

    expect(await modes.command('s1', '/limits clear')).toBe(true)
    expect(await modes.command('s1', '/nope')).toBe(false)
    expect(await modes.command('s1', '/limits broken')).toBe(false)
    expect(await modes.command('gone', '/limits clear')).toBe(false)
    expect(commands).toEqual(['/limits clear', '/nope', '/limits broken'])

    expect(await modes.saveInstructions({ agent: 'be brief' })).toBeUndefined()
  })

  it('stages the creator preset, starts a session from the section, and spends the stage once', async () => {
    const { ctx, slots, calls } = await bench()
    declareRoot(slots)
    const conversation = declareConversation(slots)
    ctx.provide('conversation', {} as never)
    const state: {
      current?: string
      byId: Record<string, {
        id: string
        blank: boolean
        projectionValues?: { agentPreset?: string | null }
      }>
    } = { byId: {} }
    const sessions = sessionsDouble(state)
    ctx.provide('sessions', sessions as never)
    const uiWorkspace = uiWorkspaceDouble()
    ctx.provide('uiWorkspace', uiWorkspace as never)
    await ctx.plugin({ inject: [...inject, 'conversation', 'sessions', 'uiWorkspace'], apply }).await()
    const section = (slots.entries('settings.section')[0]!.inject as unknown as () => AgentPresetSectionInjected)()

    await section.load()
    await section.setPickerVisible(false)
    section.startCreatorDraft?.()
    expect(uiWorkspace.starts).toHaveLength(0)
    await section.setPickerVisible(true)
    section.startCreatorDraft?.()
    expect(uiWorkspace.starts).toHaveLength(1)
    // Nothing is switched before the session the start produces exists.
    expect(calls).not.toContain('select:creator')

    // A session created before the deployment composed presets records none;
    // reading that as "already runs it" would drop the pick on the floor.
    state.current = 's1'
    state.byId['s1'] = { id: 's1', blank: true }
    sessions.notify()
    await vi.waitFor(() => { expect(calls).toContain('select:creator') })

    // Later list movements must not re-apply a stage that was spent.
    sessions.notify()
    sessions.notify()
    await Promise.resolve()
    expect(calls.filter(call => call === 'select:creator')).toHaveLength(1)
    conversation()
  })

  it('offers no creator draft while the conversation flow is absent', async () => {
    const { ctx, slots } = await bench()
    declareRoot(slots)

    await ctx.plugin({ inject: [...inject], apply }).await()

    // No conversation scope mounted: the face omits the affordance and the
    // section hides its button rather than staging into nowhere.
    const section = (slots.entries('settings.section')[0]!.inject as unknown as () => AgentPresetSectionInjected)()
    expect(section.startCreatorDraft).toBeUndefined()
  })
})

describe('AgentPresetSeatController reconciliation', () => {
  it('does not retarget a different blank Session after a Settings write', async () => {
    const select = vi.fn(() => Promise.resolve({ ok: true as const, value: 'plan' }))
    let current = {
      id: SessionId('first'), blank: true, projectionValues: { agentPreset: 'agent' },
    }
    const controller = new AgentPresetSeatController({
      remote: { agentPresets: { select } },
    } as never, () => current)
    const captured = controller.blankSessionId()
    if (captured === undefined) throw new Error('expected a blank Session')
    current = {
      id: SessionId('second'), blank: true, projectionValues: { agentPreset: 'agent' },
    }

    await controller.syncBlankSession(captured, 'plan')

    expect(select).not.toHaveBeenCalled()
  })

  it('uses the deployment default without a Session and clears it for an uncomposed Session', async () => {
    const state: { current?: { id: SessionId; blank: boolean } } = {}
    const controller = new AgentPresetSeatController({
      remote: {
        agentPresets: {
          list: () => Promise.resolve(ROSTER_ONE),
        },
      },
    } as never, () => state.current)

    await controller.load()
    await controller.apply()
    expect(controller.store.getSnapshot().current).toBe('agent')

    state.current = { id: SessionId('uncomposed'), blank: true }
    await controller.apply()
    expect(controller.store.getSnapshot().current).toBe('')
  })

  it('restores an empty current value after a refused switch for an uncomposed Session', async () => {
    const select = () => Promise.resolve({
      ok: false as const, error: new RemoteError('gateway/internal', 'selection rejected', {}),
    })
    const controller = new AgentPresetSeatController({
      remote: { agentPresets: { select } },
    } as never, () => ({ id: SessionId('uncomposed'), blank: true }))

    await controller.select('plan')

    expect(controller.store.getSnapshot()).toMatchObject({
      busy: false, current: '', error: 'selection rejected',
    })
  })

  it('keeps the bare cause of a mount failure, not the frame that names the preset again', async () => {
    const reason = 'failed to import loader entry ctx (@eddym06/traceagent-gone): Cannot find package'
    const controller = new AgentPresetSeatController({
      remote: {
        agentPresets: {
          select: () => Promise.resolve({
            ok: false as const,
            error: new RemoteError(
              'agent-preset/invalid',
              `agent-presets: preset "broken" failed to mount: ${reason}`,
              { agentPreset: 'broken', reason },
            ),
          }),
        },
      },
    } as never, () => ({ id: SessionId('uncomposed'), blank: true }))

    // The surface reporting this names the preset itself, so carrying the
    // roster's own "preset X failed to mount" frame would say it twice.
    expect(await controller.select('broken')).toBe(reason)
    expect(controller.store.getSnapshot().error).toBe(reason)
  })
})
