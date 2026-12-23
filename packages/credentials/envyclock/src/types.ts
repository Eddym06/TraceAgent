/** Client-safe request, answer, listing, and event types of the EnvyClock vault. @module @eddym06/traceagent-envyclock/types */

import type { Scoped } from '@eddym06/traceagent-scope'
import type { Agent } from '@eddym06/traceagent-agent/types'

/** Where a stored value is visible: the workspace it was saved from, or every workspace. */
export type EnvyClockScope = 'workspace' | 'global'

/**
 * Whether a command may receive the value without a question. `ask` puts each
 * command in front of the user first; `allow` is the user's standing consent.
 */
export type EnvyClockCommandUse = 'ask' | 'allow'

/** How strongly the vault's master key is protected on this machine. */
export type EnvyClockProtection =
  /** Sealed by Windows for the signed-in user; the files are useless on another account or machine. */
  | 'windows-account'
  /** An owner-only file next to the vault; whoever copies the whole folder can open it. */
  | 'key-file'

/** What the vault says about one stored value. There is no field the value could travel in. */
export interface EnvyClockEntryInfo {
  /** Name the value is used by: an environment-variable identifier. */
  name: string
  /** Where the value is visible. */
  scope: EnvyClockScope
  /** Workspace folder of a `workspace` value; absent for a `global` one. */
  workspace?: string
  /** Short title the user saw when they entered it. */
  label: string
  /** What the value is for. */
  purpose: string
  /** Hosts the user agreed `envyclock_http` may send it to. */
  hosts: string[]
  /** Whether commands may receive it without a question. */
  commands: EnvyClockCommandUse
  /** ISO-8601 instant of the first save. */
  createdAt: string
  /** ISO-8601 instant of the last save. */
  updatedAt: string
}

/** One field of the form shown to the user. */
export interface EnvyClockRequestItem {
  /** Name the value will be used by. */
  name: string
  /** Short title of the field. */
  label: string
  /** What the value is for, and where to find it. */
  purpose: string
  /** Where the value will be visible. */
  scope: EnvyClockScope
  /** Hosts the value may be sent to once the user submits the form. */
  hosts: string[]
  /** The subset of {@link hosts} the stored value is not yet allowed to reach. */
  newHosts: string[]
  /** Whether the user may leave the field empty and still submit. */
  optional: boolean
  /** What is wrong with the value there is now, shown on the field until the user types. */
  problem?: string
  /** Whether a value is stored under this name; leaving the field empty then keeps it. */
  stored: boolean
  /** Whether commands may already receive the stored value without a question. */
  commands: EnvyClockCommandUse
}

/** One value typed into the form. */
export interface EnvyClockSubmittedValue {
  /** The {@link EnvyClockRequestItem.name} it answers. */
  name: string
  /** The value; empty when the user left the field blank. */
  value: string
}

/** Durable record that a form for some values opened, or that it ended in any way. */
export interface EnvyClockFormRecord {
  /** Names the form asks for. */
  names: string[]
  /** Whether the form opened or ended. */
  open: boolean
}

/** The user's answer to one form. */
export type EnvyClockAnswer =
  | { kind: 'declined' }
  | { kind: 'submitted'; values: EnvyClockSubmittedValue[]; commands: EnvyClockCommandUse }

/** Client-safe payload of the form waterfall. */
export interface EnvyClockRequestEvent {
  /** Why the agent needs the values, in its own words. */
  reason: string
  /** Fields in display order. */
  items: EnvyClockRequestItem[]
  /** How the values are protected on the machine that will store them. */
  protection: EnvyClockProtection
  /** Shortest value the vault accepts, because a shorter one cannot be hidden reliably. */
  minLength: number
  /** Agent identity projected to the corresponding Client Context in transit. */
  agent?: Agent
  /** Cancellation lifetime of the pending request. */
  signal?: AbortSignal
}

declare module '@eddym06/traceagent-session/types' {
  interface SessionEventMap {
    /**
     * One change in the forms waiting for the user. Log-only: a session reopened
     * after a restart learns from it which forms are gone. It holds no value.
     */
    'envyclock/form': EnvyClockFormRecord
  }
}

declare module '@eddym06/cordis' {
  interface Events {
    /**
     * Ask a composed surface to collect values from the user. Return an answer
     * to claim the request or call `next()` to delegate. The answer carries the
     * plain values, so a listener must hand them back without logging, storing,
     * or displaying them. Scope-filtered dispatch (`@eddym06/traceagent-scope`):
     * agent-scoped listeners receive only that agent.
     * @param request - pending form.
     * @mode waterfall
     */
    'envyclock/request'(
      this: Scoped<Agent>,
      request: EnvyClockRequestEvent,
      next: () => Promise<EnvyClockAnswer>,
    ): Promise<EnvyClockAnswer>
  }
}
