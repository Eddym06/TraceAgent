# EnvyLock

The EnvyLock seam of [ta-envylock](../../packages/credentials/envylock): a vault for API keys, passwords, and other personal values that an agent can use and does not see. An agent names the values a task needs, the user types them into a form, and from then on the agent works with their names. The [package README](../../packages/credentials/envylock/README.md) owns the protection model and its limits.

Source: [`packages/credentials/envylock/src/index.ts`](../../packages/credentials/envylock/src/index.ts)

## How a value travels

1. The model calls `envylock_request` with names, purposes, and hosts. The call returns at once with those names, and the agent goes on working.
2. `ctx.envylock.request()` raises the `envylock/request` waterfall. A connected surface shows the form and answers with the typed values; this answer is the only message that carries them. The outcome reaches the agent as a notice that holds names only.
3. The vault encrypts each value and binds its name, visibility, hosts, and command consent to the ciphertext.
4. `envylock_run` lends a value to one shell call through [`ctx.shellEnv.lend()`](shell.md), and `envylock_http` sends it to a host the user approved. Neither puts it in a tool argument.
5. Every tool result and every text entering a [session log](session.md) passes through the vault's masking, which shows `[EnvyLock:NAME]` in place of a value.

## Stored entry

`EnvyLockEntryInfo` is everything the vault tells about a value. It has no field the value could travel in, so a listing, a Settings page, or a tool result built from it cannot leak one.

```ts type-equiv
/** What the vault says about one stored value. There is no field the value could travel in. */
interface EnvyLockEntryInfo {
  /** Name the value is used by: an environment-variable identifier. */
  name: string
  /** Where the value is visible. */
  scope: EnvyLockScope
  /** Workspace folder of a `workspace` value; absent for a `global` one. */
  workspace?: string
  /** Short title the user saw when they entered it. */
  label: string
  /** What the value is for. */
  purpose: string
  /** Hosts the user agreed `envylock_http` may send it to. */
  hosts: string[]
  /** Whether commands may receive it without a question. */
  commands: EnvyLockCommandUse
  /** ISO-8601 instant of the first save. */
  createdAt: string
  /** ISO-8601 instant of the last save. */
  updatedAt: string
}
```

`EnvyLockProtection` says how the master key is kept on this machine; the form and the Settings page show it to the user.

```ts type-equiv
/** How strongly the vault's master key is protected on this machine. */
type EnvyLockProtection =
  /** Sealed by Windows for the signed-in user; the files are useless on another account or machine. */
  | 'windows-account'
  /** An owner-only file next to the vault; whoever copies the whole folder can open it. */
  | 'key-file'
```

## Form request

The request says why the agent asks and describes each field. `newHosts` lets a surface point out a site the stored value could not reach before.

```ts type-equiv
/** Client-safe payload of the form waterfall. */
interface EnvyLockRequestEvent {
  /** Why the agent needs the values, in its own words. */
  reason: string
  /** Fields in display order. */
  items: EnvyLockRequestItem[]
  /** How the values are protected on the machine that will store them. */
  protection: EnvyLockProtection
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
type EnvyLockAnswer =
  | { kind: 'declined' }
  | { kind: 'submitted'; values: EnvyLockSubmittedValue[]; commands: EnvyLockCommandUse }
```

## Form lifetime

`request()` returns once a window can show the form; its `outcome` settles when the form ends. An agent's forms appear one after the other. `close()` ends them without storing anything, which `tool-envylock` does when the user sends a message instead. `waiting()` tells an automatic continuation, such as a goal round, to hold back. The session log records every form that opens and ends, so `takeLost()` finds the ones that a restart ended.

```ts type-equiv
/** Durable record that a form for some values opened, or that it ended in any way. */
interface EnvyLockFormRecord {
  /** Names the form asks for. */
  names: string[]
  /** Whether the form opened or ended. */
  open: boolean
}
```

## `.env` files

The secrets of a workspace's `.env` files are hidden like the vault's, and `ctx.fs` shows the files with labels through a [text view](filesystem.md#text-views). `checkEnvFiles()` reports what is wrong in them. `open()` also finds their values, with every use asked about. The [package README](../../packages/credentials/envylock/README.md#env-files) says what is hidden and what is not.

## Errors

`EnvyLockError` extends `HarnessError`. Its message names values and never contains one. Codes are `INVALID_REQUEST`, `NO_FORM`, `DELEGATED_CALLER`, `NOT_STORED`, `VALUE_TOO_SHORT`, `NOT_ALLOWED`, and `FILE_IN_GIT`.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxenvylock--envylockservice"></a>

### `ctx.envylock` — `EnvyLockService`

The vault service.

```ts cordis-catalog
/**
 * Describe the values an agent can use.
 * @param agent - the agent whose workspace applies.
 * @returns its workspace's values and the shared ones, by name.
 */
async list(agent: Agent): Promise<EnvyLockEntryInfo[]>

/**
 * Describe every stored value, for a settings page.
 * @returns all entries, by name and then workspace.
 */
async listAll(): Promise<EnvyLockEntryInfo[]>

/**
 * Read values for host code that uses them on the agent's behalf. The caller
 * must not return, log, or display them.
 * @param agent - the agent whose workspace applies.
 * @param names - value names.
 * @returns the entries in the given order.
 * @throws {EnvyLockError} code `NOT_STORED` naming every missing value.
 */
async open(agent: Agent, names: readonly string[]): Promise<VaultEntry[]>

/**
 * Show a form and return while the user fills it in. The values are stored
 * and their names noted in memory when the user submits it. An agent's forms
 * appear one after the other.
 * @param request - the asking agent, its reason, and the fields.
 * @returns the open form, with the way it ends.
 * @throws {EnvyLockError} when the request is malformed, repeats an open form, or nobody can answer it.
 */
async request(request: EnvyLockRequest): Promise<EnvyLockForm>

/**
 * Whether an agent waits for the user to answer a form.
 * @param agent - the asking agent.
 * @returns whether any of its forms has not ended.
 */
waiting(agent: Agent): boolean

/**
 * Close the forms of an agent that the user has not answered. Nothing they
 * typed is stored.
 * @param agent - the asking agent.
 * @returns the names each closed form asked for.
 */
close(agent: Agent): (readonly string[])[]

/**
 * Find the forms an earlier process left open in this session, and mark them ended.
 * @param agent - an agent whose session was just opened.
 * @returns the names asked for and never answered.
 */
takeLost(agent: Agent): string[]

/**
 * Check the `.env` files of an agent's workspace without showing a value.
 * @param agent - the agent whose workspace applies.
 * @returns each file with its findings, and whether Git leaves it out.
 */
async checkEnvFiles(agent: Agent): Promise<EnvyLockFileCheck[]>

/**
 * Store values the user typed on a page of their own, such as the key of a
 * connector. They are visible in every workspace, and a command still asks
 * before it receives one.
 * @param items - the values with their names and descriptions.
 * @throws {EnvyLockError} when a name is malformed or a value is too short to hide; nothing is stored then.
 */
async saveShared(items: readonly EnvyLockSharedValue[]): Promise<void>

/**
 * Replace the labels of shared values in a text with the values, for host
 * code that starts a program or a connection. The caller must not return,
 * log, or display the result.
 * @param text - text with labels such as `[EnvyLock:NAME]`.
 * @returns the text with the values in place.
 * @throws {EnvyLockError} code `NOT_STORED` when a shared value is missing.
 */
async fillShared(text: string): Promise<string>

/**
 * Delete one value.
 * @param place - its name, scope, and, for a workspace value, the folder.
 * @returns whether it existed.
 */
async remove(place: Pick<EnvyLockEntryInfo, 'name' | 'scope' | 'workspace'>): Promise<boolean>

/**
 * Hide stored values in a text that leaves the host.
 * @param text - text that may contain values.
 * @returns the masked text.
 */
mask(text: string): string
```

Types: [Agent](core.md)

Source: [`packages/credentials/envylock/src/index.ts`](../../packages/credentials/envylock/src/index.ts)

<a id="envylock-events"></a>

### `envylock/*` events

<a id="envylockrequest--waterfall"></a>

#### `envylock/request` — waterfall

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
'envylock/request'( this: Scoped<Agent>, request: EnvyLockRequestEvent, next: () => Promise<EnvyLockAnswer>, ): Promise<EnvyLockAnswer>
```

Types: [Agent](core.md) · [Scoped](scope.md)

Source: [`packages/credentials/envylock/src/types.ts`](../../packages/credentials/envylock/src/types.ts)
<!-- END GENERATED cordis-surface -->
