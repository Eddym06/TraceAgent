/** Which external coding agents TraceAgent may delegate to, and how each one runs. */
import clsx from 'clsx'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { Button, Tag } from '@eddym06/traceagent-client-ui-primitives'
import { SelectField, ValueField } from './fields.tsx'
import { PluginCard } from './PluginCard.tsx'
import type { ExternalAgentRow, ExternalAgentsCardFace } from './external-agents-card-controller.ts'
import type {} from './slot-contract.ts'
import css from './ExternalAgentsCard.module.css'

export type ExternalAgentsCardProps =
  PropsRuntime<'settings.plugin.item'>
  & PropsLocale<'settings.plugins'>
  & InjectFace<ExternalAgentsCardFace>

/** A command the user runs themself, with a copy button. */
function Command({ label, command, copyLabel }: { label: string; command: string; copyLabel: string }) {
  return (
    <div className={css.command}>
      <span className={css.commandLabel}>{label}</span>
      <code className={css.code}>{command}</code>
      <Button size="sm" variant="ghost" onClick={() => { void navigator.clipboard.writeText(command) }}>{copyLabel}</Button>
    </div>
  )
}

/**
 * Render the external-agents card.
 * @param props - locale copy, the card snapshot, and its form actions.
 * @returns the card.
 */
export function ExternalAgentsCard(props: ExternalAgentsCardProps) {
  const { t } = props
  const state = props.useExternalAgentsCard(snapshot => snapshot)

  const agent = ({ status, enabled, access, model, note }: ExternalAgentRow) => {
    const on = enabled.text === 'true'
    const field = (name: string) => `${status.id}_${name}`
    const text = (name: 'model' | 'note', value: ExternalAgentRow['note'], label: string, hint: string) => (
      <ValueField
        id={`plugin-config-${field(name)}`}
        label={label}
        hint={hint}
        text={value.text}
        overridden={false}
        invalid={false}
        overriddenLabel=""
        resetLabel=""
        invalidLabel=""
        disabled={!state.writable}
        onEdit={(draft) => { props.edit(field(name), draft) }}
        onReset={() => { props.resetField(field(name)) }}
      />
    )
    return (
      <section key={status.id} className={clsx(css.agent, on && css.agentOn)} data-external-agent={status.id}>
        <label className={css.head}>
          <input
            type="checkbox"
            className={css.check}
            checked={on}
            disabled={!state.writable || (!status.installed && !on)}
            onChange={(event) => { props.edit(field('enabled'), String(event.target.checked)) }}
          />
          <span className={css.name}>{status.label}</span>
          <Tag tone={status.installed ? 'neutral' : 'quiet'}>
            {t(status.installed ? 'agentsInstalled' : 'agentsMissing')}
          </Tag>
          {status.installed
            ? <Tag tone="quiet">{t(status.signedIn === 'yes' ? 'agentsSignedIn' : 'agentsSignInUnknown')}</Tag>
            : null}
          {status.active ? <Tag tone="neutral">{t('agentsActive')}</Tag> : null}
        </label>
        {status.error === '' ? null : <p className={css.error} role="alert">{status.error}</p>}
        {!status.installed && status.installCommand !== ''
          ? <Command label={t('agentsInstall')} command={status.installCommand} copyLabel={t('agentsCopy')} />
          : null}
        {on || !status.installed
          ? <Command label={t('agentsSignIn')} command={status.loginCommand} copyLabel={t('agentsCopy')} />
          : null}
        {on
          ? (
            <div className={css.options}>
              <SelectField
                id={`plugin-config-${field('access')}`}
                label={t('agentsAccess')}
                hint={t('agentsAccessHint')}
                disabled={!state.writable}
                value={access.text || 'restricted'}
                options={[['restricted', t('agentsAccessRestricted')], ['allow', t('agentsAccessAllow')]]}
                onSelect={(value) => { props.edit(field('access'), value) }}
              />
              {status.supportsModel ? text('model', model, t('agentsModel'), t('agentsModelHint')) : null}
              {text('note', note, t('agentsNote'), t('agentsNoteHint'))}
            </div>
          )
          : null}
      </section>
    )
  }

  return (
    <PluginCard
      t={t}
      titleKey="agentsTitle"
      descriptionKey="agentsDescription"
      state={state}
      onSave={() => { props.save() }}
      onDiscard={props.discard}
    >
      <div className={css.toolbar}>
        <span className={css.summary}>
          {t(state.checkFailed ? 'agentsCheckFailed' : state.checking ? 'agentsChecking' : 'agentsAppliesNext')}
        </span>
        <Button size="sm" variant="outline" disabled={state.checking} onClick={props.refresh}>{t('agentsRefresh')}</Button>
      </div>
      {state.agents.map(agent)}
    </PluginCard>
  )
}
