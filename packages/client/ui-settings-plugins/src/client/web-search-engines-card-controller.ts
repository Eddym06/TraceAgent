/**
 * The search-engine card's staged form over the `web-search` settings namespace:
 * which engine answers, and the keys of the external services.
 */
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type { SnapshotStore } from '@eddym06/traceagent-client-store'
import type { SettingsScope } from '@eddym06/traceagent-client-ui-settings/client'
import { CardForm, textField, type CardActions, type CardFieldState, type CardShell } from './card-form.ts'

/** Spelled here rather than imported: a client package must not depend on a Host package. */
export const WEB_SEARCH_ENGINES_NS = 'web-search'

/** Credential reference of each external service, by form field. */
export const EXTERNAL_KEY_REFS = {
  braveKey: 'BRAVE_SEARCH_API_KEY', exaKey: 'EXA_API_KEY', perplexityKey: 'PERPLEXITY_API_KEY',
} as const

/** Form field of one external service's key. */
export type ExternalKeyField = keyof typeof EXTERNAL_KEY_REFS

/** The fields this card edits. */
export interface WebSearchEngineSettings {
  engine?: string
  external?: string
}

/** One key control's state. */
export interface ExternalKeyState extends CardFieldState {
  configured: boolean
}

/** What the card renders. */
export interface WebSearchEnginesCardState extends CardShell {
  engine: CardFieldState
  external: CardFieldState
  keys: Readonly<Record<ExternalKeyField, ExternalKeyState>>
}

/** The registration-side face the card's slot entry injects. */
export interface WebSearchEnginesCardFace extends CardActions {
  hooks: { webSearchEnginesCard: SnapshotStore<WebSearchEnginesCardState> }
}

/** Bridges the `web-search` scope and the credentials domain onto the card. */
export class WebSearchEnginesCardController {
  private readonly form: CardForm<WebSearchEngineSettings>
  private readonly store: SnapshotStore<WebSearchEnginesCardState>
  private configured = new Set<string>()

  constructor(scope: SettingsScope<WebSearchEngineSettings>, private readonly ctx: ClientContext) {
    const fields = Object.keys(EXTERNAL_KEY_REFS) as ExternalKeyField[]
    this.form = new CardForm(
      scope,
      [textField('engine'), textField('external')],
      fields.map(field => ({ field, write: (text: string) => this.writeKey(EXTERNAL_KEY_REFS[field], text) })),
    )
    this.store = this.form.bind(() => this.projection())
    void this.readKeys()
  }

  private projection(): WebSearchEnginesCardState {
    const keys = Object.fromEntries((Object.keys(EXTERNAL_KEY_REFS) as ExternalKeyField[])
      .map(field => [field, { ...this.form.field(field), configured: this.configured.has(EXTERNAL_KEY_REFS[field]) }]))
    return {
      ...this.form.shell(),
      engine: this.form.field('engine'),
      external: this.form.field('external'),
      keys: keys as Record<ExternalKeyField, ExternalKeyState>,
    }
  }

  private async readKeys(): Promise<void> {
    const refs = Object.values(EXTERNAL_KEY_REFS)
    const response = await this.ctx.remote.credentials.describe([...refs])
    if (!response.ok) return
    this.configured = new Set(refs.filter(ref => response.value[ref]?.configured === true))
    this.store.set(this.projection())
  }

  /**
   * Read the keys again after one changed on any surface.
   * @param ref - credential reference that changed.
   */
  refreshCredential(ref: string): void {
    if ((Object.values(EXTERNAL_KEY_REFS) as string[]).includes(ref)) void this.readKeys()
  }

  private async writeKey(ref: string, value: string): Promise<boolean> {
    const response = await this.ctx.remote.credentials.set(ref, value)
    await this.readKeys()
    return response.ok
  }

  /**
   * Build the face the web search engines card renders.
   * @returns the card's face.
   */
  inject(): WebSearchEnginesCardFace {
    return { ...this.form.actions(), hooks: { webSearchEnginesCard: this.store } }
  }
}
