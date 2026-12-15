/**
 * The external-agents card: the staged form over the `external-agents` settings namespace, beside what the Host
 * reports about each agent on this computer.
 */
import type { Context as ClientContext } from '@eddym06/cordis'
import type { ExternalAgentStatus } from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type { SnapshotStore } from '@eddym06/traceagent-client-store'
import type { SettingsScope } from '@eddym06/traceagent-client-ui-settings/client'
import { CardForm, textField, type CardActions, type CardFieldSpec, type CardFieldState, type CardShell } from './card-form.ts'

/** Spelled here rather than imported: a client package must not depend on a Host package. */
export const EXTERNAL_AGENTS_NS = 'external-agents'

/** The agents the card can edit; the Host's list decides which are shown. */
export const EXTERNAL_AGENT_IDS = ['claude-code', 'codex', 'opencode', 'cursor', 'goose', 'antigravity'] as const

/** The flat settings section: `<id>_enabled`, `<id>_access`, `<id>_model`, `<id>_note`. */
export type ExternalAgentsSettings = Record<string, boolean | string | undefined>

/** One agent as the card renders it. */
export interface ExternalAgentRow {
  status: ExternalAgentStatus
  enabled: CardFieldState
  access: CardFieldState
  model: CardFieldState
  note: CardFieldState
}

/** What the card renders. */
export interface ExternalAgentsCardState extends CardShell {
  agents: readonly ExternalAgentRow[]
  /** True while the Host is being asked what is installed. */
  checking: boolean
  /** True when the last check failed. */
  checkFailed: boolean
}

/** The registration-side face the card's slot entry injects. */
export interface ExternalAgentsCardFace extends CardActions {
  /** Look for the agents again, after installing or signing in. */
  refresh: () => void
  hooks: { externalAgentsCard: SnapshotStore<ExternalAgentsCardState> }
}

/** A stored boolean, edited as the text `true` or `false`. */
function booleanField(field: string): CardFieldSpec {
  return {
    field,
    format: value => value === true ? 'true' : 'false',
    parse: text => ({ kind: 'set', value: text === 'true' }),
  }
}

/** Bridges the settings scope and the `externalAgents` Remote onto the card. */
export class ExternalAgentsCardController {
  private readonly form: CardForm<ExternalAgentsSettings>
  private readonly store: SnapshotStore<ExternalAgentsCardState>
  private statuses: readonly ExternalAgentStatus[] = []
  private checking = false
  private checkFailed = false

  constructor(scope: SettingsScope<ExternalAgentsSettings>, private readonly ctx: ClientContext) {
    this.form = new CardForm(scope, EXTERNAL_AGENT_IDS.flatMap(id => [
      booleanField(`${id}_enabled`), textField(`${id}_access`), textField(`${id}_model`), textField(`${id}_note`),
    ]))
    this.store = this.form.bind(() => this.projection())
    this.refresh()
  }

  private projection(): ExternalAgentsCardState {
    return {
      ...this.form.shell(),
      checking: this.checking,
      checkFailed: this.checkFailed,
      agents: this.statuses.map(status => ({
        status,
        enabled: this.form.field(`${status.id}_enabled`),
        access: this.form.field(`${status.id}_access`),
        model: this.form.field(`${status.id}_model`),
        note: this.form.field(`${status.id}_note`),
      })),
    }
  }

  /** Ask the Host again; an older answer never replaces a newer one. */
  refresh(): void {
    this.checking = true
    this.store.set(this.projection())
    void this.ctx.remote.externalAgents.list().then((response) => {
      this.checking = false
      this.checkFailed = !response.ok
      if (response.ok) this.statuses = response.value.agents
      this.store.set(this.projection())
    })
  }

  /**
   * The face the card's slot entry injects.
   * @returns the form actions, the refresh action, and the card snapshot.
   */
  inject(): ExternalAgentsCardFace {
    return {
      ...this.form.actions(),
      refresh: () => { this.refresh() },
      hooks: { externalAgentsCard: this.store },
    }
  }
}
