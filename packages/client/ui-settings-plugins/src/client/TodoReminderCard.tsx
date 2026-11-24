/** The plan reminder's card: when the agent is nudged to keep its task list current. */

import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { ValueField } from './fields.tsx'
import { PluginCard } from './PluginCard.tsx'
import type { TodoReminderCardFace } from './todo-reminder-card-controller.ts'
import type {} from './slot-contract.ts'

/** Props the renderer binds for the todo-reminder card. */
export type TodoReminderCardProps =
  PropsRuntime<'settings.plugin.item'>
  & PropsLocale<'settings.plugins'>
  & InjectFace<TodoReminderCardFace>

/**
 * Render the todo-reminder card.
 * @param props - locale copy, the card snapshot, and its form actions.
 * @returns the card.
 */
export function TodoReminderCard(props: TodoReminderCardProps) {
  const { t } = props
  const state = props.useTodoReminderCard(snapshot => snapshot)
  return (
    <PluginCard
      t={t}
      titleKey="todoReminderTitle"
      descriptionKey="todoReminderDescription"
      state={state}
      onSave={props.save}
      onDiscard={props.discard}
    >
      <ValueField
        id="plugin-config-todo-reminder-after"
        label={t('todoReminderAfter')}
        hint={t('todoReminderAfterHint')}
        overriddenLabel={t('overridden')}
        resetLabel={t('reset')}
        invalidLabel={t('invalidNumber')}
        numeric
        disabled={!state.writable}
        {...state.staleAfterCalls}
        onEdit={(text) => { props.edit('staleAfterCalls', text) }}
        onReset={() => { props.resetField('staleAfterCalls') }}
      />
      <ValueField
        id="plugin-config-todo-reminder-max"
        label={t('todoReminderMax')}
        hint={t('todoReminderMaxHint')}
        overriddenLabel={t('overridden')}
        resetLabel={t('reset')}
        invalidLabel={t('invalidNumber')}
        numeric
        disabled={!state.writable}
        {...state.maxStaleReminders}
        onEdit={(text) => { props.edit('maxStaleReminders', text) }}
        onReset={() => { props.resetField('maxStaleReminders') }}
      />
    </PluginCard>
  )
}
