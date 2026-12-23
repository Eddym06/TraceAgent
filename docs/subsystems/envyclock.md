# EnvyClock

The EnvyClock seam of [ta-envyclock](../../packages/credentials/envyclock): a vault for API keys, passwords, and other personal values that an agent can use and does not see. An agent names the values a task needs, the user types them into a form, and from then on the agent works with their names. The [package README](../../packages/credentials/envyclock/README.md) owns the protection model and its limits.

Source: [`packages/credentials/envyclock/src/index.ts`](../../packages/credentials/envyclock/src/index.ts)

## How a value travels

1. The model calls `envyclock_request` with names, purposes, and hosts. The tool result it gets back holds names only.
2. `ctx.envyclock.request()` raises the `envyclock/request` waterfall. A connected surface shows the form and answers with the typed values; this answer is the only message that carries them.
3. The vault encrypts each value and binds its name, visibility, hosts, and command consent to the ciphertext.
4. `envyclock_run` lends a value to one shell call through [`ctx.shellEnv.lend()`](shell.md), and `envyclock_http` sends it to a host the user approved. Neither puts it in a tool argument.
5. Every tool result and every text entering a [session log](session.md) passes through the vault's masking, which shows `[EnvyClock:NAME]` in place of a value.

## Stored entry

`EnvyClockEntryInfo` is everything the vault tells about a value. It has no field the value could travel in, so a listing, a Settings page, or a tool result built from it cannot leak one.

```ts type-equiv
/** What the vault says about one stored value. There is no field the value could travel in. */
interface EnvyClockEntryInfo {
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
```

`EnvyClockProtection` says how the master key is kept on this machine; the form and the Settings page show it to the user.

```ts type-equiv
/** How strongly the vault's master key is protected on this machine. */
type EnvyClockProtection =
  /** Sealed by Windows for the signed-in user; the files are useless on another account or machine. */
  | 'windows-account'
  /** An owner-only file next to the vault; whoever copies the whole folder can open it. */
  | 'key-file'
```

## Form request

The request says why the agent asks and describes each field. `newHosts` lets a surface point out a site the stored value could not reach before.

```ts type-equiv
/** Client-safe payload of the form waterfall. */
interface EnvyClockRequestEvent {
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
```

## Form answer

A listener hands the values back without logging, storing, or displaying them.

```ts type-equiv
/** The user's answer to one form. */
type EnvyClockAnswer =
  | { kind: 'declined' }
  | { kind: 'submitted'; values: EnvyClockSubmittedValue[]; commands: EnvyClockCommandUse }
```

## Errors

`EnvyClockError` extends `HarnessError`. Its message names values and never contains one. Codes are `INVALID_REQUEST`, `NO_FORM`, `DELEGATED_CALLER`, `ABORTED`, `NOT_STORED`, and `VALUE_TOO_SHORT`.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxenvyclock--envyclockservice"></a>

### `ctx.envyclock` — `EnvyClockService`

The vault service.

```ts cordis-catalog
/**
 * Describe the values an agent can use.
 * @param agent - the agent whose workspace applies.
 * @returns its workspace's values and the shared ones, by name.
 */
async list(agent: Agent): Promise<EnvyClockEntryInfo[]>

/**
 * Describe every stored value, for a settings page.
 * @returns all entries, by name and then workspace.
 */
async listAll(): Promise<EnvyClockEntryInfo[]>

/**
 * Read values for host code that uses them on the agent's behalf. The caller
 * must not return, log, or display them.
 * @param agent - the agent whose workspace applies.
 * @param names - value names.
 * @returns the entries in the given order.
 * @throws {EnvyClockError} code `NOT_STORED` naming every missing value.
 */
async open(agent: Agent, names: readonly string[]): Promise<VaultEntry[]>

/**
 * Show the form, store what the user typed, and note the names in memory.
 * @param request - the asking agent, its reason, and the fields.
 * @returns what was stored, or that the user declined.
 * @throws {EnvyClockError} when the request is malformed or nobody can answer it.
 */
async request(request: EnvyClockRequest): Promise<EnvyClockOutcome>

/**
 * Delete one value.
 * @param place - its name, scope, and, for a workspace value, the folder.
 * @returns whether it existed.
 */
async remove(place: Pick<EnvyClockEntryInfo, 'name' | 'scope' | 'workspace'>): Promise<boolean>

/**
 * Hide stored values in a text that leaves the host.
 * @param text - text that may contain values.
 * @returns the masked text.
 */
mask(text: string): string
```

Types: [Agent](core.md)

Source: [`packages/credentials/envyclock/src/index.ts`](../../packages/credentials/envyclock/src/index.ts)

<a id="envyclock-events"></a>

### `envyclock/*` events

<a id="envyclockrequest--waterfall"></a>

#### `envyclock/request` — waterfall

Ask a composed surface to collect values from the user. Return an answer to claim the request or call `next()` to delegate. The answer carries the plain values, so a listener must hand them back without logging, storing, or displaying them. Scope-filtered dispatch (`@eddym06/traceagent-scope`): agent-scoped listeners receive only that agent.

```ts cordis-catalog
/**
 * Ask a composed surface to collect values from the user. Return an answer
 * to claim the request or call `next()` to delegate. The answer carries the
 * plain values, so a listener must hand them back without logging, storing,
 * or displaying them. Scope-filtered dispatch (`@eddym06/traceagent-scope`):
 * agent-scoped listeners receive only that agent.
 * @param request - pending form.
 * @mode waterfall
 */
'envyclock/request'( this: Scoped<Agent>, request: EnvyClockRequestEvent, next: () => Promise<EnvyClockAnswer>, ): Promise<EnvyClockAnswer>
```

Types: [Agent](core.md) · [Scoped](scope.md)

Source: [`packages/credentials/envyclock/src/types.ts`](../../packages/credentials/envyclock/src/types.ts)
<!-- END GENERATED cordis-surface -->
