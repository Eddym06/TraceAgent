/**
 * The Skills half of the header Overview menu's "MCP & Skills" submenu: the
 * skills the model may load right now, each with where it comes from, and a
 * way into the full manager. The list is read once each time the submenu opens
 * (an occurrence only exists while it is showing).
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { StateDot } from '@eddym06/traceagent-client-ui-primitives'
import type { SkillManagerSnapshot } from '@eddym06/traceagent-api-remotes/client'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type { NS } from './index.ts'
import css from './OverviewSection.module.css'

/** What the section asks of its plugin. */
export interface SkillsOverviewSectionInjected {
  /** Read the installation's skills. */
  readonly list: () => Promise<SkillManagerSnapshot>
  /** Open the skills manager in Settings. */
  readonly manage: () => void
}

/** The section's composed props. */
export type SkillsOverviewSectionProps =
  & PropsRuntime<'sidebar.right.overview.extensions'>
  & SkillsOverviewSectionInjected
  & PropsLocale<typeof NS>

/* jscpd:ignore-start -- the Skills overview follows the MCP overview row for row; each is a standalone client plugin. */
/**
 * Render the Skills block.
 * @param props - the owner's dismiss, the plugin's operations, and copy.
 * @returns the heading, one row per skill, and the manage link.
 */
export function SkillsOverviewSection({ dismiss, list, manage, t }: SkillsOverviewSectionProps): ReactNode {
  const [snapshot, setSnapshot] = useState<SkillManagerSnapshot | 'failed' | undefined>(undefined)
  useEffect(() => {
    let live = true
    list().then(
      (value) => { if (live) setSnapshot(value) },
      () => { if (live) setSnapshot('failed') },
    )
    return () => { live = false }
  }, [list])
  if (snapshot === undefined) return <p className={css.hint}>{t('loading')}</p>
  if (snapshot === 'failed') return <p className={css.hint}>{t('error')}</p>
  return (
    <section className={css.section} data-overview-section="skills">
      <h4 className={css.heading}>{t('overviewTitle')}</h4>
      {snapshot.skills.length === 0 && <p className={css.hint}>{t('overviewEmpty')}</p>}
      {snapshot.skills.map(skill => (
        <div key={`${skill.source}:${skill.name}`} className={css.item} title={skill.description}>
          <StateDot state={skill.modelInvocable ? 'done' : 'idle'} />
          <span className={css.name}>{skill.name}</span>
          <span className={css.meta}>{skill.source}</span>
        </div>
      ))}
      <button type="button" className={css.manage} onClick={() => { manage(); dismiss() }}>
        {t('overviewManage')}
      </button>
    </section>
  )
}
/* jscpd:ignore-end */
