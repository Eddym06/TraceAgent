/** The todo-reminder card's staged form over the `todo-reminder` settings namespace. */

import type { SnapshotStore } from '@eddym06/traceagent-client-store'
import type { SettingsScope } from '@eddym06/traceagent-client-ui-settings/client'
import { CardForm, numberField, type CardActions, type CardFieldState, type CardShell } from './card-form.ts'

/**
 * Namespace of the stale-plan reminder's user-owned settings. Spelled here rather than
 * imported: a client package must not depend on a Host package.
 */
export const TODO_REMINDER_NS = 'todo-reminder'

/** The two fields this card edits; both are whole numbers where 0 turns the reminder off. */
export interface TodoReminderSettings {
  /** Tool calls without a plan update before the agent is reminded. */
  staleAfterCalls?: number
  /** Reminders the agent may ignore in a row before it is left alone. */
  maxStaleReminders?: number
}

/** What the todo-reminder card renders. */
export interface TodoReminderCardState extends CardShell {
  /** Calls before a reminder. */
  staleAfterCalls: CardFieldState
  /** Reminders in a row. */
  maxStaleReminders: CardFieldState
}

/** The registration-side face the todo-reminder card's slot entry injects. */
export interface TodoReminderCardFace extends CardActions {
  hooks: {
    /** Card snapshot bound by the renderer as useTodoReminderCard. */
    todoReminderCard: SnapshotStore<TodoReminderCardState>
  }
}

/** Bridges the `todo-reminder` scope onto the card's staged form. */
export class TodoReminderCardController {
  private readonly form: CardForm<TodoReminderSettings>
  private readonly store: SnapshotStore<TodoReminderCardState>

  /** @param scope - the bound settings scope for the `todo-reminder` namespace. */
  constructor(scope: SettingsScope<TodoReminderSettings>) {
    this.form = new CardForm(scope, [numberField('staleAfterCalls'), numberField('maxStaleReminders')])
    this.store = this.form.bind(() => this.projection())
  }

  private projection(): TodoReminderCardState {
    return {
      ...this.form.shell(),
      staleAfterCalls: this.form.field('staleAfterCalls'),
      maxStaleReminders: this.form.field('maxStaleReminders'),
    }
  }

  /**
   * Build the face the card's slot registration injects.
   * @returns the card's snapshot and its form actions.
   */
  inject(): TodoReminderCardFace {
    return { hooks: { todoReminderCard: this.store }, ...this.form.actions() }
  }
}
