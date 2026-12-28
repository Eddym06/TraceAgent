/**
 * EnvyLock (`ctx.envylock`): a vault for API keys, passwords, and other
 * personal values that an agent can use and cannot see. The user types a value
 * into a form; the vault encrypts it under `$TA_HOME/.envylock`, tells the
 * agent only its name and purpose, hands the plain value to host code that uses
 * it on the agent's behalf, and masks it in every tool result and in every text
 * entering a session log.
 *
 * The masking recognizes a value and its common encodings. It is not a barrier
 * against a program that receives the value and deliberately disguises it; the
 * package README states what is prevented, what is reduced, and what is left.
 * @module @eddym06/traceagent-envylock
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { Context, Service } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { z as zod } from 'zod'
import type { Agent } from '@eddym06/traceagent-agent'
import { GLOBAL_MEMORY_SCOPE, MAX_ENTRY_TEXT_LENGTH } from '@eddym06/traceagent-agent-memory'
import type { FsTarget } from '@eddym06/traceagent-fs'
import { resolveTaHome } from '@eddym06/traceagent-home-paths'
import { HarnessError } from '@eddym06/traceagent-llm'
import { scopeTarget } from '@eddym06/traceagent-scope'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-session-projection'
import type { ToolDispatchExecution, ToolExecutionResult } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-user-approval'
import type { JsonValue } from '@eddym06/traceagent-util-values'
import { maskAssignments } from './dotenv.ts'
import { EnvFiles, isEnvFile, namesEnvFile } from './envfiles.ts'
import type { EnvFileReport } from './envfiles.ts'
import { leftOutOfGit } from './ignored.ts'
import { mapStrings, maskFor, MIN_VALUE_LENGTH, Redactor } from './redact.ts'
import type { RedactedValue } from './redact.ts'
import type {
  EnvyLockAnswer, EnvyLockEntryInfo, EnvyLockProtection, EnvyLockRequestItem, EnvyLockScope,
} from './types.ts'
import { VaultFile } from './vault.ts'
import type { VaultContent, VaultEntry } from './vault.ts'

export type * from './types.ts'
export { maskFor, MIN_VALUE_LENGTH } from './redact.ts'

/** Folder of the vault inside the harness home. */
export const VAULT_FOLDER = '.envylock'

declare module '@eddym06/cordis' {
  interface Context {
    envylock: EnvyLockService
  }
}

declare module '@eddym06/traceagent-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Names asked for in EnvyLock forms that opened and have not ended. */
    envylockForms: readonly string[]
  }
}

const openNamesSchema = zod.array(zod.string())

/** Plugin config. */
export interface Config {
  /** Harness home that holds the vault folder; defaults to `$TA_HOME` or `~/.ta`. */
  taHome?: string
  /** Most fields one form may ask for; a longer list is a sign the agent should split its work. */
  maxItems?: number
}

/** Stable failures the model-facing tools turn into guidance. */
export type EnvyLockErrorCode =
  /** A request or name is malformed. */
  | 'INVALID_REQUEST'
  /** No surface that can show the form is connected. */
  | 'NO_FORM'
  /** The calling agent works for another agent and cannot ask the user. */
  | 'DELEGATED_CALLER'
  /** No value is stored under the name in this workspace. */
  | 'NOT_STORED'
  /** The user submitted a value the vault cannot hide. */
  | 'VALUE_TOO_SHORT'
  /** The user did not allow a stored value to be written into a file. */
  | 'NOT_ALLOWED'
  /** Git would commit the file a stored value was about to be written into. */
  | 'FILE_IN_GIT'

/** Failure of a vault operation. Its message names values and never contains one. */
export class EnvyLockError extends HarnessError {
  /**
   * @param message - what happened, in terms of value names.
   * @param code - stable reason.
   * @param options - the underlying failure.
   */
  constructor(message: string, override readonly code: EnvyLockErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'EnvyLockError'
  }
}

/** One value an agent asks for. */
export interface EnvyLockAsk {
  /** Name to use the value by: an upper-case environment-variable identifier. */
  readonly name: string
  /** Short title of the field. */
  readonly label: string
  /** What the value is for, and where the user finds it. */
  readonly purpose: string
  /** Where the value should be visible. */
  readonly scope: EnvyLockScope
  /** Hosts `envylock_http` may send it to. */
  readonly hosts: readonly string[]
  /** Whether the user may leave it out. */
  readonly optional: boolean
  /** What is wrong with the value there is now, for the user. */
  readonly problem?: string
}

/** One value for {@link EnvyLockService.saveShared}. */
export interface EnvyLockSharedValue {
  /** Name to use the value by: an upper-case environment-variable identifier. */
  readonly name: string
  /** Short title shown in Settings. */
  readonly label: string
  /** What the value is for. */
  readonly purpose: string
  /** The value itself. */
  readonly value: string
}

/** One form an agent shows. */
export interface EnvyLockRequest {
  /** The asking agent; its workspace owns the `workspace` values. */
  readonly agent: Agent
  /** Why the values are needed. */
  readonly reason: string
  /** Fields, in display order. */
  readonly items: readonly EnvyLockAsk[]
}

/** How one form ended. */
export type EnvyLockOutcome =
  | { readonly kind: 'declined' }
  /** {@link EnvyLockService.close} or the end of the agent closed it; what the user had typed is gone. */
  | { readonly kind: 'closed' }
  | {
    readonly kind: 'failed'
    /** What went wrong, in terms of value names. */
    readonly message: string
    /** Whether the user had already sent an answer, which was then lost. */
    readonly answered: boolean
  }
  | {
    readonly kind: 'saved'
    /** Entries now stored, in form order. */
    readonly saved: readonly EnvyLockEntryInfo[]
    /** Names the user left empty without a stored value to keep. */
    readonly skipped: readonly string[]
    /** Why the memory notebook could not be updated, when it could not. */
    readonly memoryProblem?: string
  }

/** Findings about one `.env` file. */
export interface EnvyLockFileCheck extends Omit<EnvFileReport, 'path'> {
  /** Whether Git leaves the file out, as it must with a file that holds secrets. */
  readonly leftOutOfGit: boolean
}

/** One form the user can answer while the agent goes on working. */
export interface EnvyLockForm {
  /** Names it asks for, in form order. */
  readonly names: readonly string[]
  /** Settles when the form ends. It never rejects. */
  readonly outcome: Promise<EnvyLockOutcome>
}

/** Bookkeeping of one form until it ends. */
interface OpenForm {
  readonly names: readonly string[]
  /** Withdraws the form from every window. */
  readonly lifetime: AbortController
  /** Settles once a window can show the form, with the failure when none can. */
  readonly shown: PromiseWithResolvers<Error | undefined>
  outcome: Promise<EnvyLockOutcome>
  /** Whether the session log says that this form is open. */
  recorded: boolean
  /** Whether the user's answer arrived, after which closing comes too late. */
  answered: boolean
}

const NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/
/** Label that stands for a shared value in the settings of host code. */
const SHARED_LABEL = /\[EnvyLock:([A-Z][A-Z0-9_]*)\]/g

/** Variables that decide which programs or libraries a command loads; a stored value must never replace one. */
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  'PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'SHELL', 'COMSPEC', 'IFS', 'ENV', 'BASH_ENV', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'PWD',
  'NODE_OPTIONS', 'NODE_PATH', 'PYTHONPATH', 'PYTHONSTARTUP', 'PYTHONHOME', 'PSMODULEPATH',
])
const RESERVED_PREFIX = /^(?:TA|LD|DYLD)_/

/** A DNS name or address with an optional port, and nothing else of a URL. */
const HOST_PATTERN = /^(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[[0-9a-f:]+\])(?::\d{1,5})?$/

/** Arguments that name the file a tool reads or writes. */
const FILE_ARGUMENT = /^(?:file_?)?path$|^file$/i

/** Files a patch text changes. */
const PATCHED_FILE = /^(?:\+\+\+ (?:b\/)?|\*\*\* (?:Add|Update) File: )(\S+)/gm

/** Arguments a program runs or reads, where only a real value works. */
const RUN_ARGUMENT = /^(?:command|setup|code|script|input|stdin|text)$/

/** Arguments that search or explain, where a label is only mentioned. */
const SEARCH_ARGUMENT = /^(?:pattern|query|description|reason)$/

/** Arguments that name files or commands; text being written may mention the vault folder freely. */
const PATH_ARGUMENT = /path|file|dir|cwd|root|command|setup|pattern|glob|url/i

function workspaceOf(agent: Agent): string {
  return agent.session.header.cwd ?? ''
}

function visibleIn(info: EnvyLockEntryInfo, workspace: string): boolean {
  return info.scope === 'global' || info.workspace === workspace
}

/** Whether two entries occupy the same place: one name per workspace, and one per name for every workspace. */
function samePlace(left: EnvyLockEntryInfo, right: Pick<EnvyLockEntryInfo, 'name' | 'scope' | 'workspace'>): boolean {
  return left.name === right.name && left.scope === right.scope && left.workspace === right.workspace
}

/** Entries an agent in one workspace can use, the workspace's own value first when a name exists twice. */
function visibleEntries(entries: readonly VaultEntry[], workspace: string): VaultEntry[] {
  const own = entries.filter(entry => entry.info.scope === 'workspace' && visibleIn(entry.info, workspace))
  const shared = entries.filter(entry =>
    entry.info.scope === 'global' && !own.some(candidate => candidate.info.name === entry.info.name))
  return [...own, ...shared].sort((left, right) => left.info.name.localeCompare(right.info.name))
}

/** Memory notebook an entry is noted in, as a key of {@link VaultContent.notes}. */
function notebookOf(info: Pick<EnvyLockEntryInfo, 'scope' | 'workspace'>): string {
  return info.scope === 'global' ? 'global' : `workspace:${String(info.workspace)}`
}

/** The note that reminds later sessions which values exist. */
function noteText(entries: readonly EnvyLockEntryInfo[]): string {
  const head = 'EnvyLock keeps these values for you. You can use them and never see them: envylock_run puts them in a command, '
    + 'envylock_http in a web request, and envylock_request asks the user for a new one or a replacement. Stored:'
  const lines: string[] = []
  let length = head.length
  for (const [index, entry] of entries.entries()) {
    const line = `\n- ${entry.name}: ${entry.label}. ${entry.purpose}`
    const rest = `\n- and ${String(entries.length - index)} more; see envylock_list`
    if (length + line.length + rest.length > MAX_ENTRY_TEXT_LENGTH) {
      lines.push(rest)
      break
    }
    lines.push(line)
    length += line.length
  }
  return head + lines.join('')
}

/** The vault service. */
export class EnvyLockService extends Service {
  static inject = ['agents', 'sessionProjections', 'sessions', 'tools']

  static Config: z<Config> = z.object({
    taHome: z.string(),
    maxItems: z.number().step(1).min(1).default(12),
  })

  private readonly vault: VaultFile
  private readonly maxItems: number
  private content: VaultContent = { entries: [], notes: {} }
  private redactor = new Redactor([])
  /** Values replaced or deleted while this process runs, which a program started earlier may still print. */
  private readonly retired = new Map<string, RedactedValue>()
  /** Identity of the vault file {@link content} was read from; another process may replace the file. */
  private stamp: string | undefined
  private reportedFailure = false
  /** Forms that have not ended, by asking agent, oldest first; the user sees the first of each agent. */
  private readonly forms = new Map<Agent, readonly OpenForm[]>()
  /** The settings files of the workspaces in use, whose secrets are hidden like the vault's. */
  private readonly envFiles = new EnvFiles(
    () => new Map(this.content.entries.map(({ info, value }) => [info.name, value])),
    () => { this.hideValues() },
  )
  /** The tool call that is running, for a question about writing a stored value into a file. */
  private readonly calls = new AsyncLocalStorage<ToolDispatchExecution>()

  constructor(ctx: Context, config: Config) {
    super(ctx, 'envylock')
    this.vault = new VaultFile(join(resolveTaHome(config.taHome), VAULT_FOLDER), process.platform)
    this.maxItems = config.maxItems as number
    ctx.sessions.filterText(text => this.redactor.text(text))
    ctx.tools.guard(execution => this.vaultPathReason(execution.arguments))
    // Prepended, so every other wrapper, hook, and nested caller sees the masked result.
    ctx.on('tools/execute', async (execution, next) => {
      const root = execution.agent === undefined ? '' : workspaceOf(execution.agent)
      const asked = JSON.stringify(execution.arguments)
      // Before the call, so that its live output is masked, and after it, because it may have written a file.
      await this.envFiles.refresh(root, asked)
      const result = await this.calls.run(execution, () => next())
      await this.refreshMasking()
      const mentioned = asked + JSON.stringify(result.isError ? result.content : result.value)
      await this.envFiles.refresh(root, mentioned)
      return this.maskResult(result, namesEnvFile(asked))
    }, { prepend: true })
    ctx.tools.guard(execution => this.misplacedLabel(execution.name, execution.arguments))
    ctx.inject(['fs'], (scope) => {
      scope.effect(() => scope.fs.setTextView({
        covers: target => isEnvFile(target.displayPath) || isEnvFile(String(target.targetKey)),
        show: (target, stored) => this.envFiles.show(String(target.targetKey), stored),
        store: (target, shown, stored) => this.storeEnvFile(target, shown, stored),
      }), 'envylock: labelled settings files')
    })
    ctx.on('agent/created', ({ agent }) => { void this.envFiles.refresh(workspaceOf(agent), '') })
    ctx.sessionProjections.register({
      key: 'envylockForms',
      stateVersion: 1,
      stateSchema: openNamesSchema,
      init: () => [],
      apply: (state, event) => {
        if (event.type !== 'envylock/form') return state
        const { names, open } = event.data
        return open ? [...state, ...names] : state.filter(name => !names.includes(name))
      },
    })
    const drop = (gone: (agent: Agent) => boolean): void => {
      for (const [agent, forms] of [...this.forms]) {
        if (!gone(agent)) continue
        // Forgotten first, so the log keeps them open and the reopened session is told.
        this.forms.delete(agent)
        for (const form of forms) form.lifetime.abort()
      }
    }
    ctx.on('agent/disposed', ({ agent }) => { drop(candidate => candidate === agent) })
    ctx.effect(() => () => { drop(() => true) }, 'envylock: open forms')
  }

  protected async [Service.init](): Promise<void> {
    await this.refreshMasking()
  }

  /** How the vault is protected on this machine. */
  get protection(): EnvyLockProtection {
    return this.vault.protection
  }

  /**
   * Describe the values an agent can use.
   * @param agent - the agent whose workspace applies.
   * @returns its workspace's values and the shared ones, by name.
   */
  async list(agent: Agent): Promise<EnvyLockEntryInfo[]> {
    await this.refresh()
    return visibleEntries(this.content.entries, workspaceOf(agent)).map(entry => entry.info)
  }

  /**
   * Describe every stored value, for a settings page.
   * @returns all entries, by name and then workspace.
   */
  async listAll(): Promise<EnvyLockEntryInfo[]> {
    await this.refresh()
    const key = (info: EnvyLockEntryInfo): string => `${info.name}\0${info.workspace ?? ''}`
    return this.content.entries.map(entry => entry.info).sort((left, right) => key(left).localeCompare(key(right)))
  }

  /**
   * Read values for host code that uses them on the agent's behalf. The caller
   * must not return, log, or display them.
   * @param agent - the agent whose workspace applies.
   * @param names - value names.
   * @returns the entries in the given order.
   * @throws {EnvyLockError} code `NOT_STORED` naming every missing value.
   */
  async open(agent: Agent, names: readonly string[]): Promise<VaultEntry[]> {
    await this.refresh()
    const visible = new Map(visibleEntries(this.content.entries, workspaceOf(agent)).map(entry => [entry.info.name, entry]))
    await this.envFiles.refresh(workspaceOf(agent), '')
    for (const name of names) {
      const known = this.envFiles.lookup(name)
      if (visible.has(name) || known?.path === undefined || !this.envFiles.holds(workspaceOf(agent), known.path)) continue
      // A value of a .env file has no approvals of its own, so every use is asked about.
      const info = { name, scope: 'workspace', label: name, purpose: '', hosts: [], commands: 'ask', createdAt: '', updatedAt: '' } as const
      visible.set(name, { info: { ...info, hosts: [] }, value: known.value })
    }
    const missing = names.filter(name => !visible.has(name))
    if (missing.length > 0) {
      throw new EnvyLockError(
        `EnvyLock has no value named ${missing.join(', ')} in this workspace; ask for it with envylock_request`,
        'NOT_STORED',
      )
    }
    return names.map(name => visible.get(name) as VaultEntry)
  }

  /**
   * Show a form and return while the user fills it in. The values are stored
   * and their names noted in memory when the user submits it. An agent's forms
   * appear one after the other.
   * @param request - the asking agent, its reason, and the fields.
   * @returns the open form, with the way it ends.
   * @throws {EnvyLockError} when the request is malformed, repeats an open form, or nobody can answer it.
   */
  async request(request: EnvyLockRequest): Promise<EnvyLockForm> {
    const { agent } = request
    this.requireRoot(agent)
    const asks = this.validate(request)
    const names = asks.map(ask => ask.name)
    const open = this.forms.get(agent) ?? []
    const repeated = names.filter(name => open.some(form => form.names.includes(name)))
    if (repeated.length > 0) {
      throw new EnvyLockError(
        `the user already has a form open for ${repeated.join(', ')}; a message will say how it ended`,
        'INVALID_REQUEST',
      )
    }
    const previous = open.at(-1)
    const form: OpenForm = {
      names, lifetime: new AbortController(), shown: Promise.withResolvers(), recorded: false, answered: false,
      outcome: Promise.resolve({ kind: 'closed' }),
    }
    this.forms.set(agent, [...open, form])
    // A form behind another one counts as open from now on; the first counts once a window can show it.
    if (previous !== undefined) this.record(agent, form)
    form.outcome = this.collect(form, request, asks, previous)
    const failure = previous === undefined ? await form.shown.promise : undefined
    if (failure !== undefined) throw failure
    return { names, outcome: form.outcome }
  }

  /**
   * Whether an agent waits for the user to answer a form.
   * @param agent - the asking agent.
   * @returns whether any of its forms has not ended.
   */
  waiting(agent: Agent): boolean {
    return this.forms.has(agent)
  }

  /**
   * Close the forms of an agent that the user has not answered. Nothing they
   * typed is stored.
   * @param agent - the asking agent.
   * @returns the names each closed form asked for.
   */
  close(agent: Agent): (readonly string[])[] {
    const closing = (this.forms.get(agent) ?? []).filter(form => !form.answered && !form.lifetime.signal.aborted)
    for (const form of closing) form.lifetime.abort()
    return closing.map(form => form.names)
  }

  /**
   * Find the forms an earlier process left open in this session, and mark them ended.
   * @param agent - an agent whose session was just opened.
   * @returns the names asked for and never answered.
   */
  takeLost(agent: Agent): string[] {
    // The constructor registers the key, so its state exists.
    const lost = [...this.ctx.sessionProjections.stateOf(agent.session, 'envylockForms') as readonly string[]]
    if (lost.length > 0) agent.session.append('envylock/form', { names: lost, open: false }, { ignorable: true })
    return lost
  }

  /**
   * Check the `.env` files of an agent's workspace without showing a value.
   * @param agent - the agent whose workspace applies.
   * @returns each file with its findings, and whether Git leaves it out.
   */
  async checkEnvFiles(agent: Agent): Promise<EnvyLockFileCheck[]> {
    const root = workspaceOf(agent)
    await this.envFiles.refresh(root, '.env')
    return await Promise.all((await this.envFiles.check(root)).map(async ({ path, ...report }) => ({
      ...report, leftOutOfGit: await leftOutOfGit(path),
    })))
  }

  /**
   * Store values the user typed on a page of their own, such as the key of a
   * connector. They are visible in every workspace, and a command still asks
   * before it receives one.
   * @param items - the values with their names and descriptions.
   * @throws {EnvyLockError} when a name is malformed or a value is too short to hide; nothing is stored then.
   */
  async saveShared(items: readonly EnvyLockSharedValue[]): Promise<void> {
    const malformed = items.filter(({ name }) => !NAME_PATTERN.test(name))
    if (malformed.length > 0) {
      throw new EnvyLockError(`${malformed.map(item => item.name).join(', ')} is not an upper-case identifier`, 'INVALID_REQUEST')
    }
    const empty = items.filter(({ value }) => value === '')
    if (empty.length > 0) throw new EnvyLockError(`${empty.map(item => item.name).join(', ')} has no value`, 'INVALID_REQUEST')
    await this.save(
      items.map(({ name, label, purpose }) => ({
        name, label, purpose, scope: 'global', hosts: [], newHosts: [], optional: false, stored: false, commands: 'ask',
      })),
      { kind: 'submitted', values: items.map(({ name, value }) => ({ name, value })), commands: 'ask' },
      '',
    )
  }

  /**
   * Replace the labels of shared values in a text with the values, for host
   * code that starts a program or a connection. The caller must not return,
   * log, or display the result.
   * @param text - text with labels such as `[EnvyLock:NAME]`.
   * @returns the text with the values in place.
   * @throws {EnvyLockError} code `NOT_STORED` when a shared value is missing.
   */
  async fillShared(text: string): Promise<string> {
    await this.refresh()
    return text.replaceAll(SHARED_LABEL, (_label, name: string) => {
      const entry = this.content.entries.find(({ info }) => info.scope === 'global' && info.name === name)
      if (entry === undefined) throw new EnvyLockError(`EnvyLock has no shared value named ${name}`, 'NOT_STORED')
      return entry.value
    })
  }

  /**
   * Delete one value.
   * @param place - its name, scope, and, for a workspace value, the folder.
   * @returns whether it existed.
   */
  async remove(place: Pick<EnvyLockEntryInfo, 'name' | 'scope' | 'workspace'>): Promise<boolean> {
    await this.refresh()
    if (!this.content.entries.some(entry => samePlace(entry.info, place))) return false
    this.adopt(await this.vault.modify(current => ({
      ...current,
      entries: current.entries.filter(entry => !samePlace(entry.info, place)),
    })))
    await this.syncNotes([place])
    return true
  }

  /**
   * Hide stored values in a text that leaves the host.
   * @param text - text that may contain values.
   * @returns the masked text.
   */
  mask(text: string): string {
    return this.redactor.text(text)
  }

  private requireRoot(agent: Agent): void {
    if (this.ctx.agents.roots().includes(agent)) return
    throw new EnvyLockError(
      'only the lead agent can ask the user for a value; say in your final result which value you need and why',
      'DELEGATED_CALLER',
    )
  }

  private validate({ reason, items }: EnvyLockRequest): EnvyLockAsk[] {
    const invalid = (message: string): never => { throw new EnvyLockError(message, 'INVALID_REQUEST') }
    if (reason.trim() === '') invalid('reason must say why the values are needed')
    if (items.length === 0) invalid('ask for at least one value')
    if (items.length > this.maxItems) invalid(`ask for at most ${String(this.maxItems)} values in one form`)
    const seen = new Set<string>()
    return items.map((item) => {
      if (!NAME_PATTERN.test(item.name)) invalid(`"${item.name}" is not a valid name; use upper-case letters, digits, and underscores, such as OPENAI_API_KEY`)
      if (RESERVED_NAMES.has(item.name) || RESERVED_PREFIX.test(item.name)) invalid(`${item.name} is reserved for the system; choose another name`)
      if (seen.has(item.name)) invalid(`${item.name} is asked for twice`)
      seen.add(item.name)
      if (item.label.trim() === '' || item.purpose.trim() === '') invalid(`${item.name} needs a label and a purpose the user can understand`)
      const hosts = [...new Set(item.hosts.map(host => host.trim().toLowerCase()))]
      const badHost = hosts.find(host => !HOST_PATTERN.test(host))
      if (badHost !== undefined) invalid(`"${badHost}" is not a host; write only the name, such as api.openai.com`)
      return { ...item, label: item.label.trim(), purpose: item.purpose.trim(), hosts }
    })
  }

  private formItem(ask: EnvyLockAsk, workspace: string): EnvyLockRequestItem {
    const stored = this.storedAt(ask, workspace)
    return {
      name: ask.name,
      label: ask.label,
      purpose: ask.purpose,
      scope: ask.scope,
      hosts: [...ask.hosts],
      newHosts: ask.hosts.filter(host => stored?.info.hosts.includes(host) !== true),
      optional: ask.optional,
      ...ask.problem === undefined || ask.problem.trim() === '' ? {} : { problem: ask.problem.trim() },
      stored: stored !== undefined,
      commands: stored?.info.commands ?? 'ask',
    }
  }

  private storedAt(item: Pick<EnvyLockAsk, 'name' | 'scope'>, workspace: string): VaultEntry | undefined {
    const place = { name: item.name, scope: item.scope, ...item.scope === 'workspace' ? { workspace } : {} }
    return this.content.entries.find(entry => samePlace(entry.info, place))
  }

  /** Show one form when its turn comes, store the answer, and report how it ended. */
  private async collect(
    form: OpenForm, request: EnvyLockRequest, asks: readonly EnvyLockAsk[], previous: OpenForm | undefined,
  ): Promise<EnvyLockOutcome> {
    const { agent } = request
    const workspace = workspaceOf(agent)
    let outcome: EnvyLockOutcome
    try {
      await previous?.outcome
      await this.refresh()
      const items = asks.map(ask => this.formItem(ask, workspace))
      form.lifetime.signal.throwIfAborted()
      const answer = await this.ask(form, request, items)
      // An answer that crossed a close on its way loses: the user already moved on.
      form.lifetime.signal.throwIfAborted()
      form.answered = true
      outcome = answer.kind === 'declined' ? { kind: 'declined' } : await this.save(items, answer, workspace)
    } catch (error) {
      form.shown.resolve(error as Error)
      outcome = form.lifetime.signal.aborted
        ? { kind: 'closed' }
        : { kind: 'failed', message: (error as Error).message, answered: form.answered }
    }
    this.finish(agent, form)
    return outcome
  }

  private async save(
    items: readonly EnvyLockRequestItem[], answer: Extract<EnvyLockAnswer, { kind: 'submitted' }>, workspace: string,
  ): Promise<EnvyLockOutcome> {
    const { saved, skipped } = await this.store(items, answer, workspace)
    const memoryProblem = await this.syncNotes(saved)
    return { kind: 'saved', saved, skipped, ...memoryProblem === undefined ? {} : { memoryProblem } }
  }

  private record(agent: Agent, form: OpenForm): void {
    form.recorded = true
    agent.session.append('envylock/form', { names: [...form.names], open: true }, { ignorable: true })
  }

  private finish(agent: Agent, form: OpenForm): void {
    const forms = this.forms.get(agent)
    // The agent ended first; its log still says the form is open, which the reopened session reads.
    if (forms === undefined) return
    const rest = forms.filter(candidate => candidate !== form)
    if (rest.length > 0) this.forms.set(agent, rest)
    else this.forms.delete(agent)
    if (form.recorded) agent.session.append('envylock/form', { names: [...form.names], open: false }, { ignorable: true })
  }

  private async ask(form: OpenForm, { agent, reason }: EnvyLockRequest, items: EnvyLockRequestItem[]): Promise<EnvyLockAnswer> {
    const window = { missing: false }
    const answer = this.ctx.waterfall(scopeTarget(agent, agent), 'envylock/request', {
      reason: reason.trim(),
      items,
      protection: this.protection,
      minLength: MIN_VALUE_LENGTH,
      agent,
      signal: form.lifetime.signal,
    }, () => {
      window.missing = true
      return Promise.reject(new EnvyLockError(
        'no window that can show the EnvyLock form is connected; ask the user to open TraceAgent and try again',
        'NO_FORM',
      ))
    })
    // Without any listener the fallback above has already run.
    if (!window.missing) {
      if (!form.recorded) this.record(agent, form)
      form.shown.resolve(undefined)
    }
    // A window that does not let go of its form must not hold back the agent or its next form.
    const withdrawn = Promise.withResolvers<never>()
    form.lifetime.signal.addEventListener('abort', () => { withdrawn.reject(form.lifetime.signal.reason) })
    return await Promise.race([answer, withdrawn.promise])
  }

  private async store(
    items: readonly EnvyLockRequestItem[],
    answer: Extract<EnvyLockAnswer, { kind: 'submitted' }>,
    workspace: string,
  ): Promise<{ saved: EnvyLockEntryInfo[]; skipped: string[] }> {
    // The answer crossed the wire, so its fields are matched against the form instead of trusted.
    const typed = new Map(answer.values.map(({ name, value }) => [name, value]))
    const short = items.filter(({ name }) => {
      const length = (typed.get(name) ?? '').length
      return length > 0 && length < MIN_VALUE_LENGTH
    })
    if (short.length > 0) {
      throw new EnvyLockError(
        `${short.map(item => item.name).join(', ')} has fewer than ${String(MIN_VALUE_LENGTH)} characters, which EnvyLock cannot hide reliably; nothing was saved`,
        'VALUE_TOO_SHORT',
      )
    }
    const saved: EnvyLockEntryInfo[] = []
    const skipped: string[] = []
    const now = new Date().toISOString()
    this.adopt(await this.vault.modify((current) => {
      let entries = [...current.entries]
      for (const item of items) {
        const place = { name: item.name, scope: item.scope, ...item.scope === 'workspace' ? { workspace } : {} }
        const previous = entries.find(entry => samePlace(entry.info, place))
        const value = (typed.get(item.name) ?? '') || previous?.value
        if (value === undefined) {
          skipped.push(item.name)
          continue
        }
        const info: EnvyLockEntryInfo = {
          ...place,
          label: item.label,
          purpose: item.purpose,
          // A new value starts from the hosts on the form; keeping the old value keeps what it could already reach.
          hosts: [...new Set([...value === previous?.value ? previous.info.hosts : [], ...item.hosts])],
          commands: answer.commands === 'allow' ? 'allow' : 'ask',
          createdAt: previous?.info.createdAt ?? now,
          updatedAt: now,
        }
        entries = [...entries.filter(entry => !samePlace(entry.info, place)), { info, value }]
        saved.push(info)
      }
      return { ...current, entries }
    }))
    return { saved, skipped }
  }

  /** Bring the notes of the notebooks the changed places belong to up to date; returns why it could not. */
  private async syncNotes(changed: readonly Pick<EnvyLockEntryInfo, 'scope' | 'workspace'>[]): Promise<string | undefined> {
    const memory = this.ctx.get('agentMemory')
    if (memory === undefined) return undefined
    const notes = new Map(Object.entries(this.content.notes))
    try {
      for (const notebook of new Set(changed.map(notebookOf))) {
        const scope = notebook === 'global' ? GLOBAL_MEMORY_SCOPE : notebook.slice('workspace:'.length)
        const entries = this.content.entries.map(entry => entry.info).filter(info => notebookOf(info) === notebook)
        const known = memory.list(scope).find(note => note.id === notes.get(notebook))
        if (entries.length === 0) {
          if (known !== undefined) await memory.forget(scope, known.id)
          notes.delete(notebook)
          continue
        }
        const note = await memory.remember(scope, noteText(entries), known?.id)
        notes.set(notebook, note.id)
      }
    } catch (error) {
      return (error as Error).message
    }
    this.adopt(await this.vault.modify(current => ({ ...current, notes: Object.fromEntries(notes) })))
    return undefined
  }

  /** Read the vault again when another process, or nobody yet, wrote the file this content came from. */
  private async refresh(): Promise<void> {
    const stamp = await this.fileStamp()
    if (stamp === this.stamp) return
    this.adopt(await this.vault.read())
    this.stamp = stamp
  }

  /** {@link refresh} for the masking paths, where an unreadable vault must not fail unrelated work. */
  private async refreshMasking(): Promise<void> {
    try {
      await this.refresh()
      this.reportedFailure = false
    } catch (error) {
      if (this.reportedFailure) return
      this.reportedFailure = true
      this.ctx.logger.warn('envylock: %s', (error as Error).message)
    }
  }

  private async fileStamp(): Promise<string> {
    const info = await stat(join(this.vault.folder, 'vault.json'), { bigint: true }).catch(() => undefined)
    return info === undefined ? 'absent' : `${String(info.mtimeNs)}:${String(info.size)}:${String(info.ino)}`
  }

  /** Make decrypted content current and hide its values from now on. */
  private adopt(content: VaultContent): void {
    for (const { info, value } of this.content.entries) this.retired.set(value, { name: info.name, value })
    this.content = content
    // A label names one value, and the vault's names come first. This hides the values too.
    this.envFiles.relabel()
  }

  private hideValues(): void {
    const current = this.content.entries.map((entry): RedactedValue => ({ name: entry.info.name, value: entry.value }))
    const values = [...current, ...this.envFiles.everywhere(), ...this.retired.values()]
    const key = this.vault.masterKey
    const keys = key === undefined
      ? []
      : [{ name: 'vault key', value: key.toString('base64') }, { name: 'vault key', value: key.toString('hex') }]
    this.redactor = new Redactor([...values, ...keys], this.envFiles.besideName())
  }

  /**
   * Turn the labelled content of a settings file into what goes on disk.
   * @param target - the file.
   * @param shown - its new content, with labels.
   * @param stored - its current content, or undefined for a new file.
   */
  private async storeEnvFile(target: FsTarget, shown: string, stored: string | undefined): Promise<string> {
    const path = String(target.targetKey)
    const incoming = [...this.envFiles.resolve(path, stored ?? '', shown)].filter(([, known]) => known.path !== path)
    if (incoming.length > 0 && !await leftOutOfGit(path)) {
      throw new EnvyLockError(
        `Git would commit "${target.displayPath}", so no stored value is written into it; add it to .gitignore first`,
        'FILE_IN_GIT',
      )
    }
    const agent = this.calls.getStore()?.agent
    const foreign = incoming
      .filter(([, known]) => known.path === undefined || agent === undefined || !this.envFiles.holds(workspaceOf(agent), known.path))
      .map(([label]) => label)
    if (foreign.length > 0) await this.askForFile(foreign, basename(path))
    return this.envFiles.store(path, stored ?? '', shown)
  }

  /** Ask the user before a value of the vault, or of another project, is written into a file of this one. */
  private async askForFile(names: readonly string[], file: string): Promise<void> {
    const call = this.calls.getStore()
    const approval = this.ctx.get('approval')
    const outcome = call?.agent === undefined || approval === undefined
      ? undefined
      : await approval.request({
        agent: call.agent,
        toolName: call.name,
        callId: call.callId,
        reason: `EnvyLock: write ${names.join(', ')} to ${file}`,
        reasonCode: 'envylock.file',
        risk: 'high',
        // The edit itself goes through the checkpointed file tools.
        reversible: true,
        signal: call.signal,
      })
    if (outcome === 'allowed-once') return
    throw new EnvyLockError(
      `the user did not allow ${names.join(', ')} to be written into ${file}; programs can also receive it from envylock_run`,
      'NOT_ALLOWED',
    )
  }

  /** Why a call may not run because it would put a label where only a real value works, or undefined. */
  private misplacedLabel(tool: string, args: unknown): string | undefined {
    if (tool.startsWith('envylock_')) return undefined
    /** The first label in a place that needs a real value; `path` is the file the surrounding edit names. */
    const find = (value: unknown, key: string, path: string | undefined): string | undefined => {
      if (typeof value === 'string') {
        const files = path === undefined ? [...value.matchAll(PATCHED_FILE)].map(match => match[1] as string) : [path]
        const wrong = files.length === 0 ? RUN_ARGUMENT.test(key) : !SEARCH_ARGUMENT.test(key) && !files.every(isEnvFile)
        return wrong ? this.envFiles.labelsKnownIn(value)[0] : undefined
      }
      if (value === null || typeof value !== 'object') return undefined
      const entries = Array.isArray(value) ? value.map(item => [key, item] as const) : Object.entries(value)
      const own = entries.find(([name, item]) => typeof item === 'string' && FILE_ARGUMENT.test(name))?.[1] as string | undefined
      for (const [name, item] of entries) {
        const found = find(item, name, own ?? path)
        if (found !== undefined) return found
      }
      return undefined
    }
    const label = find(args, '', undefined)
    if (label === undefined) return undefined
    return `${maskFor(label)} is a label, not the value: it works only as a value in a .env file, through the file tools. `
      + 'Let the program read the variable from its environment, or use envylock_run or envylock_http'
  }

  private maskResult(result: ToolExecutionResult, namesFile: boolean): ToolExecutionResult {
    if (!result.isError) {
      const known = this.redactor.json(result.value)
      // A file on another machine, or in a container, was never read here; its assignments are recognized by their form.
      const value = namesFile ? mapStrings(known, maskAssignments) : known
      // The registry renders a replaced value again, so its content and card data are masked with it.
      return value === result.value ? result : { ...result, value }
    }
    const message = this.redactor.text(result.error.message)
    const content = this.redactor.json(result.content as unknown as JsonValue) as unknown as typeof result.content
    if (message === result.error.message && content === (result.content)) return result
    return { ...result, content, error: { ...result.error, message } }
  }

  /** Why a call may not run because it names the vault folder, or undefined. */
  private vaultPathReason(args: unknown): string | undefined {
    const folder = this.vault.folder.replaceAll('\\', '/').toLowerCase()
    const names = (text: string): boolean => {
      const plain = text.replaceAll('\\', '/').replaceAll(/\/+/g, '/').toLowerCase()
      return plain.includes(folder) || plain.includes(`/${VAULT_FOLDER}`) || resolve(text).replaceAll('\\', '/').toLowerCase().startsWith(folder)
    }
    const visit = (value: unknown, relevant: boolean): boolean => {
      if (typeof value === 'string') return relevant && names(value)
      if (value === null || typeof value !== 'object') return false
      if (Array.isArray(value)) return value.some(item => visit(item, relevant))
      return Object.entries(value).some(([key, item]) => visit(item, PATH_ARGUMENT.test(key)))
    }
    return visit(args, false)
      ? 'the EnvyLock folder is private; use the stored values with envylock_run or envylock_http, and see their names with envylock_list'
      : undefined
  }
}

export default EnvyLockService
