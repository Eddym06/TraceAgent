/** Skill management registered into Web Settings. */

import type {} from '@eddym06/traceagent-client-locale/client'
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-client-ui-settings/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
// Type-only: pulls the command UI's Context merge (ctx.commandUi).
import type {} from '@eddym06/traceagent-client-ui-commands/client'
import { IconSkillOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import { SkillsOverviewSection, type SkillsOverviewSectionInjected } from './OverviewSection.tsx'
import { SkillsSettingsTab, type SkillsSettingsTabInjected } from './SkillsSettingsTab.tsx'
import { en, es, type SkillsLocaleKey } from './locales.ts'

export type { SkillsSettingsTabInjected, SkillsSettingsTabProps } from './SkillsSettingsTab.tsx'
export type { SkillsLocaleKey } from './locales.ts'
export type { SkillsOverviewSectionInjected, SkillsOverviewSectionProps } from './OverviewSection.tsx'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Skills settings tab copy. */
    'settings.skills': SkillsLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'settings.skills'

/** Services required by the Settings registration and generated Remote face. */
export const inject = ['slots', 'locale', 'remote', 'remote.skillManager', 'settingsNavigation', 'sidebarRight']

/** Contribute the Skills tab to the Plugins settings section and the `/skill` composer command that opens it. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-settings-skills: dictionaries')

  const t = ctx.locale.bind(NS)
  const injected: SkillsSettingsTabInjected = {
    async list() {
      const result = await ctx.remote.skillManager.listSkills()
      if (!result.ok) throw new Error(`skillManager.listSkills failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async create(input) {
      const result = await ctx.remote.skillManager.createSkill(input)
      if (!result.ok) throw new Error(`skillManager.createSkill failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async remove(name) {
      const result = await ctx.remote.skillManager.removeSkill({ name })
      if (!result.ok) throw new Error(`skillManager.removeSkill failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async describe(name, description) {
      const result = await ctx.remote.skillManager.describeSkill({ name, ...description === undefined ? {} : { description } })
      if (!result.ok) throw new Error(`skillManager.describeSkill failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
  }

  // `/skill` (and the composer menu's Skill row) sends the user to the Skills tab.
  ctx.inject(['commandUi'], (scope: ClientContext) => {
    scope.effect(() => scope.commandUi.register({
      name: 'skill',
      label: () => t('commandLabel'),
      description: () => t('commandDescription'),
      icon: IconSkillOutline16,
      available: () => true,
      ui: { kind: 'action', run: () => { ctx.settingsNavigation.open('plugins', 'skills') } },
    }), 'ui-settings-skills: /skill command')
  })

  // The Skills block of the header Overview menu's MCP & Skills submenu.
  const overview: SkillsOverviewSectionInjected = {
    list: injected.list,
    manage: () => { ctx.settingsNavigation.open('plugins', 'skills') },
  }
  ctx.effect(() => ctx.slots.inject('sidebar.right.overview.extensions', () => ctx.slots.register({
    name: 'sidebar.right.overview.extensions',
    id: 'skills',
    order: 20,
    locale: NS,
    inject: () => overview,
  }, SkillsOverviewSection)), 'ui-settings-skills: overview section')

  ctx.slots.inject('settings.plugins.tab', () => ctx.slots.register({
    name: 'settings.plugins.tab',
    id: 'skills',
    order: 30,
    label: () => t('tab'),
    locale: NS,
    inject: () => injected,
  }, SkillsSettingsTab))
}
