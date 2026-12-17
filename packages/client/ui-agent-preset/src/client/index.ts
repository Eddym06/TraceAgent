/**
 * Agent-preset surface plugin, browser half — two surfaces over one roster:
 * the composer's mode menu (each mode with its saved access level, the
 * instructions editor, and the turn limit) and a settings section that
 * manages the roster (copy, delete, default, and the way into a preset's own
 * files).
 *
 * The mode and its access live in the composer only: the session header and
 * the new-session screen no longer repeat them. The default preset is edited
 * where the roster is visible — the settings section's "make default" — so
 * General settings carries no duplicate control for the same field.
 */

// Type-only: pulls the Session Controller service merge (ctx.sessions).
import type {} from '@eddym06/traceagent-api-session-controller/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@eddym06/traceagent-client-locale/client'
// Type-only: pulls the ctx.remote merge and the forwarded-event key face
// (the settings invalidation rides the allowlist) into this program.
import type {} from '@eddym06/traceagent-api-remotes/client'
// Type-only: pulls the settings shell's SlotMap merge (the 'settings.section' entry).
import type {} from '@eddym06/traceagent-client-ui-settings/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
// Type-only: pulls the Workspace UI navigation service merge (ctx.uiWorkspace).
import type {} from '@eddym06/traceagent-client-ui-workspace/client'
import type { Context as ClientContext } from '@eddym06/cordis'
import { ModeSelect } from './ModeSelect.tsx'
import type { ModeSelectInjected } from './ModeSelect.tsx'
import { AgentPresetSection } from './AgentPresetSection.tsx'
import type { AgentPresetSectionInjected } from './AgentPresetSection.tsx'
import { AgentPresetSeatController } from './seat-store.ts'
import { AgentPresetSectionController } from './section-store.ts'
import { en, es, type AgentPresetSettingsKey } from './locales.ts'
import { AGENT_PRESET_SETTINGS_NS, AgentPresetSettingsController, writeInstructions } from './settings-store.ts'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Agent-preset surface copy. */
    'settings.agentPreset': AgentPresetSettingsKey
  }
}

export type { AgentPresetSectionInjected, AgentPresetSectionProps } from './AgentPresetSection.tsx'
export type { AgentPresetSeatState } from './seat-store.ts'
export {
  draftBlocker, type AgentPresetSectionState, type CopyDraft, type PresetRow, type PresetView,
} from './section-store.ts'
export type { AgentPresetOption, AgentPresetSettingsState } from './settings-store.ts'
export { AGENT_PRESET_SETTINGS_NS, writeDefaultPreset } from './settings-store.ts'

/** Required services (cordis fiber inject). */
export const inject = [
  'slots', 'locale', 'remote', 'remote.agentPresets', 'remote.settings',
]

/**
 * Mount the roster surfaces: the composer's mode menu and the settings section.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  const controller = new AgentPresetSettingsController(ctx)
  // One roster, two surfaces plus the next-session stage. The stage lives in a
  // later scope, so it subscribes here rather than being reached from this one.
  const rosterReaders = new Set<() => void>()
  const section = new AgentPresetSectionController(ctx, () => {
    void controller.load()
    for (const read of rosterReaders) read()
  })

  ctx.effect(() => ctx.locale.register('settings.agentPreset', { es, en }), 'ui-agent-preset: settings row dictionaries')

  ctx.effect(() => {
    // The roster is a live directory and the default is a settings field, so
    // both an external settings edit and a reconnect can move this row.
    const refresh = (): void => {
      void controller.load()
      // The section reads the same roster and marks the same default, so a
      // change made from either surface converges both.
      if (section.store.getSnapshot().status !== 'idle') void section.load()
    }
    const disposers = [
      ctx.remote.$on('settings/document-updated', (ns) => {
        if (ns !== AGENT_PRESET_SETTINGS_NS) return
        refresh()
      }),
      ctx.on('connection/reset', () => {
        refresh()
        for (const read of rosterReaders) read()
      }),
    ]
    return () => { for (const dispose of disposers) dispose() }
  }, 'ui-agent-preset: settings refresh')

  // The settings section's conversational authoring entry: stage the
  // self-referential preset and land a new session on it. Bound inside the
  // conversation scope below (the seat and the session flow live there) and
  // unbound with it, so the section's face reads the current binding per
  // render and simply hides the button while no flow exists.
  let creatorDraft: (() => void) | undefined
  let activeSeat: AgentPresetSeatController | undefined

  // The next-session stage and the composer's mode menu: the stage belongs to
  // the flow rather than to any one session, and the menu to the session.
  ctx.inject(['slots', 'conversation', 'sessions', 'uiWorkspace'], (scope: ClientContext) => {
    const seat = new AgentPresetSeatController(scope, () => {
      const state = scope.sessions.list.getSnapshot()
      return state.current === undefined ? undefined : state.byId[state.current]
    })
    activeSeat = seat
    scope.effect(() => {
      // Connecting a workspace either creates a blank session or reuses one,
      // and either way the stage predates it — so it is applied when the
      // session arrives, not when it was made.
      const stop = scope.sessions.list.subscribe(() => { void seat.apply() })
      // The stage falls back to the deployment default, so a default changed
      // from the settings surface moves that fallback too. A staged pick
      // survives: `load()` prefers it over the refreshed fallback.
      const settingsMoved = scope.remote.$on('settings/document-updated', (ns) => {
        if (ns !== AGENT_PRESET_SETTINGS_NS) return
        void seat.load()
      })
      // Authoring writes a FILE, not a setting, so nothing on the wire
      // announces it; the stage re-reads the roster with the other surfaces.
      const readRoster = (): void => { void seat.load() }
      rosterReaders.add(readRoster)
      // Stage WITHOUT applying — the still-current running session would
      // refuse the swap and drop the stage — then start the session it lands
      // on: the list-change applier composes the blank session the
      // workspace connect produces or reuses.
      creatorDraft = () => {
        if (!section.store.getSnapshot().showPicker) return
        seat.stage('creator')
        scope.uiWorkspace.startSession()
      }
      const modeSelect = scope.slots.register({
        name: 'conversation.input.left',
        id: 'agent-mode',
        order: 5,
        locale: 'settings.agentPreset',
        inject: (): ModeSelectInjected => ({
          hooks: { agentPresets: controller.store },
          load: () => controller.load(),
          saveInstructions: instructions => writeInstructions(scope, instructions),
          select: async (sessionId, id) => {
            const result = await scope.remote.agentPresets.select(sessionId as never, id)
            return result.ok ? undefined : ('reason' in result.error.details && typeof result.error.details.reason === 'string'
              ? result.error.details.reason
              : result.error.message)
          },
          setAccess: async (sessionId, mode, access) => {
            const result = await scope.remote.agentPresets.setAccess(sessionId as never, mode, access)
            return result.ok ? undefined : result.error.message
          },
          command: async (sessionId, line) => {
            const session = scope.sessions.binding(sessionId as never)?.session
            if (session === undefined) return false
            const result = await session.command(line)
            return result.ok && result.value.matched
          },
        }),
      }, ModeSelect)
      return () => {
        stop()
        settingsMoved()
        modeSelect()
        rosterReaders.delete(readRoster)
        creatorDraft = undefined
        activeSeat = undefined
      }
    }, 'ui-agent-preset: composer mode menu')
  })

  /** Capture the exact blank Session one Settings action may update. */
  const captureBlankSessionSync = (): ((id: string) => Promise<string | undefined>) => {
    const seat = activeSeat
    const sessionId = seat?.blankSessionId()
    return async (id: string) => {
      if (seat === undefined || sessionId === undefined || activeSeat !== seat) return undefined
      return await seat.syncBlankSession(sessionId, id)
    }
  }

  const sectionInjected = (): AgentPresetSectionInjected => ({
    hooks: { agentPresetSection: section.store },
    load: () => section.load(),
    view: (id: string) => section.view(id),
    closeView: () => { section.closeView() },
    beginCopy: (from: string) => { section.beginCopy(from) },
    cancelCopy: () => { section.cancelCopy() },
    setCopyId: (id: string) => { section.setCopyId(id) },
    setCopyName: (name: string) => { section.setCopyName(name) },
    confirmCopy: () => section.confirmCopy(),
    openLocation: (id: string) => section.openLocation(id),
    ...creatorDraft === undefined ? {} : { startCreatorDraft: creatorDraft },
    confirmDelete: (id: string | null) => { section.confirmDelete(id) },
    remove: () => section.remove(),
    makeDefault: (id: string) => section.makeDefault(id, captureBlankSessionSync()),
    setPickerVisible: (showPicker: boolean) => section.setPickerVisible(showPicker, captureBlankSessionSync()),
  })

  // Ordered after Models: choosing a model is routine, and composing an
  // agent is the deployment-shaping act behind it.
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'agent-presets',
    order: 20,
    label: () => ctx.locale.bind('settings.agentPreset')('nav'),
    locale: 'settings.agentPreset',
    inject: sectionInjected,
  }, AgentPresetSection))
}
