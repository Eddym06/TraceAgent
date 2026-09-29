/**
 * Programmatic navigation into Settings. The settings shell, its sections, and
 * their tabs keep their open/selected state locally, so a feature that wants to
 * send the user to one of them (a composer command, an empty-state link) posts
 * a request here; the shell claims the section, the section claims the tab.
 */

import { Service } from '@eddym06/cordis'
import type { Context } from '@eddym06/cordis'
import { createSnapshotStore, type SnapshotStore } from '@eddym06/traceagent-client-store'

/** A request that goes unclaimed this long is stale and ignored. */
const REQUEST_TTL_MS = 3000

/** Observable state: the tick advances on every request so subscribers re-check. */
export interface SettingsNavigationSnapshot {
  /** Number of requests posted so far. */
  readonly seq: number
}

declare module '@eddym06/cordis' {
  interface Context {
    settingsNavigation: SettingsNavigation
  }
}

/** Pending target of the latest request. */
interface PendingRequest {
  /** Section the request names. */
  readonly section: string
  /** Tab inside the section, when the request names one. */
  readonly tab: string | undefined
  /** Whether the shell has already taken the section. */
  sectionClaimed: boolean
  /** Post time, for staleness. */
  readonly at: number
}

/** Service holding at most one unclaimed navigation request. */
export class SettingsNavigation extends Service {
  /** Observable tick the shell and sections subscribe to. */
  readonly store: SnapshotStore<SettingsNavigationSnapshot> = createSnapshotStore<SettingsNavigationSnapshot>({ seq: 0 })
  private pending: PendingRequest | undefined

  /**
   * @param ctx - the providing plugin's context.
   */
  constructor(ctx: Context) {
    super(ctx, 'settingsNavigation')
  }

  /**
   * Ask Settings to open on a section, optionally on one of its tabs.
   * @param section - the settings section id (for example `plugins`).
   * @param tab - the tab id inside that section, when it has tabs.
   */
  open(section: string, tab?: string): void {
    this.pending = { section, tab, sectionClaimed: false, at: Date.now() }
    this.store.set({ seq: this.store.getSnapshot().seq + 1 })
  }

  /**
   * Take the section of the pending request, once; the tab stays pending for
   * the section to claim.
   * @returns the section id, or undefined when nothing fresh is pending.
   */
  claimSection(): string | undefined {
    const request = this.fresh()
    if (request === undefined || request.sectionClaimed) return undefined
    request.sectionClaimed = true
    if (request.tab === undefined) this.pending = undefined
    return request.section
  }

  /**
   * Take the tab of the pending request for one section, once.
   * @param section - the id of the claiming section.
   * @returns the tab id, or undefined when nothing fresh is pending for it.
   */
  claimTab(section: string): string | undefined {
    const request = this.fresh()
    if (request === undefined || request.section !== section || request.tab === undefined) return undefined
    this.pending = undefined
    return request.tab
  }

  /** The pending request, dropping it when it has gone stale. */
  private fresh(): PendingRequest | undefined {
    if (this.pending !== undefined && Date.now() - this.pending.at > REQUEST_TTL_MS) this.pending = undefined
    return this.pending
  }
}
