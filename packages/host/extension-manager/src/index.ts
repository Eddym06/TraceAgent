/**
 * Remote service behind the Extensions page: it installs, opens, connects, and
 * removes programs that have their own screen and that the agent works with.
 * Each one stays a separate program; the agent reaches it over MCP.
 * @module @eddym06/traceagent-host-extension-manager
 */

import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Context, Fiber } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { writeFileAtomic } from '@eddym06/traceagent-atomic-write'
import { taHomePath } from '@eddym06/traceagent-home-paths'
import type {} from '@eddym06/traceagent-host-mcp-manager'
import type * as mcpClient from '@eddym06/traceagent-mcp-client'
import * as skillFilesystem from '@eddym06/traceagent-skill-filesystem'
import type {} from '@eddym06/traceagent-tools'
import { Remote, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import {
  addressOf, askPort, connectionConfig, DESCRIPTION, INSTALL_ARGS, OPEN_ARGS, PORT_SPAN, PORT_VARIABLE,
  readInstalled, readProject, SERVER_NAME, UNINSTALL_ARGS, UNINSTALL_KEY, USAGE, type InstalledCopy,
} from './agent3d.ts'
import { internals } from './internals.ts'
import { downloadInstaller, ExtensionFailure, findInstaller, type PublishedInstaller } from './release.ts'
import type {
  ExtensionActivity, ExtensionConnectInput, ExtensionInput, ExtensionInstaller, ExtensionPhase, ExtensionProblem,
  ExtensionProblemCode, ExtensionQuestionCopy, ExtensionView,
} from './types.ts'

export type * from './types.ts'

/** Plugin configuration. */
export interface Config {
  /** File that remembers what the user connected. Omission resolves to `extensions.json` under this installation's home. */
  stateFile?: string
  /** Installer file on this computer to use in place of the published one, for trying a build before it is published. */
  installer?: string
  /** First port on which Agent3D is expected. */
  port: number
  /** Time between two looks at a connected program, in milliseconds. */
  probeMs: number
  /** How long a program may take to answer one look, in milliseconds. Windows needs about two seconds to refuse a closed port. */
  probeTimeoutMs: number
  /** How long a program may take to open or to leave, in milliseconds. */
  startTimeoutMs: number
  /** How long an answer about the published versions is kept, in milliseconds. */
  releaseCacheMs: number
  /** How long the name of the open project is kept, in milliseconds. */
  projectCacheMs: number
}

/** What the state file holds for one extension. */
interface SavedState {
  readonly enabled: boolean
  readonly copy: ExtensionQuestionCopy
}

/** Time between two looks while a program opens, closes, or connects. */
const WAIT_STEP_MS = 250

/** What the model reads when it turns on a program that cannot be opened. */
const MODEL_REASONS: Partial<Record<ExtensionProblemCode | 'busy', string>> = {
  missing: 'Agent3D is closed, and it was not installed from here, so it cannot be opened from here. Ask the user to open it and try again.',
  port: 'Another program is using the address of Agent3D. Ask the user to close it or to open Agent3D again.',
  start: 'Agent3D did not finish opening. Ask the user to look at it, and try again.',
}

/** What a failure nobody foresaw means for the user, by the action in which it happened. */
const UNEXPECTED: Record<'downloading' | 'opening' | 'uninstalling', ExtensionProblemCode> = {
  downloading: 'installer', opening: 'start', uninstalling: 'uninstall',
}

const NO_COPY: ExtensionQuestionCopy = { header: 'Agent3D', allow: 'Allow', refuse: 'Do not allow' }

/** Remote service that owns the installation and the connection of each extension. */
export class ExtensionManagerGateway extends TypertRemoteService {
  static inject = ['mcpManager', 'tools']

  /** Runtime schema. */
  static Config: z<Partial<Config>, Config> = z.object({
    stateFile: z.string(),
    installer: z.string(),
    port: z.number().step(1).min(1).max(65_535 - PORT_SPAN).default(8100),
    probeMs: z.number().min(1).default(3000),
    probeTimeoutMs: z.number().min(1).default(5000),
    startTimeoutMs: z.number().min(1).default(180_000),
    releaseCacheMs: z.number().min(0).default(600_000),
    projectCacheMs: z.number().min(0).default(5000),
  })

  private readonly stateFile: string
  private readonly stop = new AbortController()
  /** Settles when the saved choice is read and, for an extension in use, the computer was looked at. */
  private readonly ready: Promise<void>
  /** The first look at the computer: at startup for an extension in use, else when a page asks. */
  private firstLook: Promise<void> | undefined

  private saved: SavedState = { enabled: false, copy: NO_COPY }
  private installed: InstalledCopy | undefined
  /** Folder the installer registered when it is not the usual one; undefined before it was looked up, and after each action. */
  private chosenFolder: string | undefined
  /** Address of the open program's screen; empty while it is closed. */
  private address = ''
  private project: { readonly name: string; readonly at: number } = { name: '', at: 0 }
  /** Whether something that is not the program answers on its port. */
  private portTaken = false
  private installer: ExtensionInstaller & { readonly at: number; readonly published?: PublishedInstaller } = { state: 'unknown', version: '', bytes: 0, at: 0 }
  private lookingUp = false

  private activity: ExtensionActivity | null = null
  private problem: ExtensionProblem | null = null
  /** The action in progress; a second one waits for the user to press again. */
  private work: { readonly done: Promise<void>; readonly cancel: AbortController } | undefined

  private connection: { readonly address: string; readonly close: () => Promise<void> } | undefined
  private guides: { readonly directory: string; readonly close: () => Promise<void> } | undefined
  private withdraw: (() => void) | undefined
  /** What the connected program says about using it. */
  private instructions = ''
  /** Why its last connection failed. */
  private connectionProblem = ''
  /**
   * Mounts the connection and the guide below this plugin. Built from the
   * constructor's context: `this.ctx` of a call that arrives through another
   * context would look their services up in that one.
   */
  private readonly mount: {
    readonly connection: (client: typeof mcpClient, config: mcpClient.ConfigInput) => Fiber
    readonly guides: (config: skillFilesystem.Config) => Fiber
  }
  /** Serializes the looks, which mount and unmount plugins. */
  private looks: Promise<void> = Promise.resolve()

  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'extensionManager')
    this.stateFile = config.stateFile ?? taHomePath('extensions.json')
    this.mount = {
      connection: (client, input) => ctx.plugin(client, input),
      guides: input => ctx.plugin(skillFilesystem, input),
    }
    ctx.on('mcp/connection', ({ serverName, status }) => {
      if (serverName !== SERVER_NAME) return
      this.instructions = status.state === 'connected' ? status.instructions ?? '' : this.instructions
      this.connectionProblem = status.state === 'connected' ? '' : status.reason
    })
    this.ready = this.load()
    ctx.effect(() => {
      const timer = setInterval(() => { if (this.saved.enabled) void this.look() }, config.probeMs)
      timer.unref()
      return () => {
        clearInterval(timer)
        this.stop.abort()
      }
    }, 'extension-manager: watch the connected program')
  }

  // ---- What is on this computer ----

  /** Whether the plugin is going away; a method, because it changes while a look waits. */
  private stopped(): boolean {
    return this.stop.signal.aborted
  }

  private async load(): Promise<void> {
    try {
      const state = JSON.parse(await readFile(this.stateFile, 'utf8')) as { agent3d?: SavedState }
      if (state.agent3d !== undefined) this.saved = state.agent3d
    } catch (error) {
      // Before the first connection there is no file; any other failure only forgets that choice.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.ctx.logger.warn(`extension-manager: cannot read ${this.stateFile}: ${String(error)}`)
    }
    // Nothing on the computer is asked before the user wants an extension or opens its page.
    if (this.saved.enabled) await (this.firstLook = this.look())
  }

  /** Wait until the computer was looked at once. */
  private async looked(): Promise<void> {
    await this.ready
    await (this.firstLook ??= this.look())
  }

  private async save(next: SavedState): Promise<void> {
    await mkdir(dirname(this.stateFile), { recursive: true })
    await writeFileAtomic(this.stateFile, `${JSON.stringify({ agent3d: next }, undefined, 2)}\n`, { mode: 0o600 })
    this.saved = next
  }

  /** The copy the installer left: in its default folder, or where the user told it to go. */
  private async findInstalled(): Promise<InstalledCopy | undefined> {
    if (internals.platform !== 'win32') return undefined
    const usual = await readInstalled(internals.defaultDirectory())
    if (usual !== undefined) return usual
    if (this.chosenFolder === undefined) {
      const entry = await internals.run('reg.exe', ['query', UNINSTALL_KEY, '/v', 'InstallLocation']).catch(() => undefined)
      this.chosenFolder = /InstallLocation\s+REG_SZ\s+(.+?)\r?$/m.exec(entry?.stdout ?? '')?.[1] ?? ''
    }
    return this.chosenFolder === '' ? undefined : readInstalled(this.chosenFolder)
  }

  /** Find the open program; it stays on its address through a long calculation that leaves it silent. */
  private async findAddress(): Promise<string> {
    const { port, probeTimeoutMs } = this.config
    if (this.address !== '') {
      const answer = await askPort(Number(new URL(this.address).port), probeTimeoutMs)
      if (answer === 'program' || answer === 'silent') return this.address
    }
    const first = await askPort(port, probeTimeoutMs)
    this.portTaken = false
    if (first === 'program') return addressOf(port)
    if (first !== 'other') return ''
    const others = Array.from({ length: PORT_SPAN }, (_value, index) => port + index + 1)
    const answers = await Promise.all(others.map(candidate => askPort(candidate, probeTimeoutMs)))
    const found = others[answers.indexOf('program')]
    this.portTaken = found === undefined
    return found === undefined ? '' : addressOf(found)
  }

  /** Look at the computer and make the agent's tools, guides, and server notice match what is there. */
  private look(): Promise<void> {
    const turn = this.looks.then(async () => {
      if (this.stopped()) return
      const [installed, address] = await Promise.all([this.findInstalled(), this.findAddress()])
      if (this.stopped()) return
      this.installed = installed
      this.address = address
      await this.connect()
      await this.teach()
      this.offer()
    })
    // A failed look leaves the last facts in place; the next one starts afresh.
    this.looks = turn.catch((error: unknown) => { this.ctx.logger.warn(`extension-manager: ${String(error)}`) })
    return this.looks
  }

  private async connect(): Promise<void> {
    const wanted = this.saved.enabled ? this.address : ''
    if ((this.connection?.address ?? '') === wanted) return
    await this.connection?.close()
    this.connection = undefined
    if (wanted === '') return
    this.connectionProblem = ''
    // Loaded at the first connection: its SDK runs programs, which the browser-only host cannot even import.
    const client = await import('@eddym06/traceagent-mcp-client')
    const fiber = this.mount.connection(client, connectionConfig(wanted, this.saved.copy))
    this.connection = { address: wanted, close: async () => { await fiber.dispose() } }
    // It refuses to start when the user already added a server of this name by hand.
    await fiber.await().catch((error: unknown) => { this.connectionProblem = (error as Error).message })
  }

  private async teach(): Promise<void> {
    const wanted = this.saved.enabled ? this.installed?.guides ?? '' : ''
    if ((this.guides?.directory ?? '') === wanted) return
    await this.guides?.close()
    this.guides = undefined
    if (wanted === '') return
    const fiber = this.mount.guides({
      providerName: SERVER_NAME, includeDefaultRoots: false, customSkillDirs: [wanted], watch: false,
    })
    this.guides = { directory: wanted, close: async () => { await fiber.dispose() } }
  }

  private offer(): void {
    if (!this.saved.enabled) {
      this.withdraw?.()
      this.withdraw = undefined
      return
    }
    this.withdraw ??= this.ctx.mcpManager.provide({
      serverName: SERVER_NAME,
      description: DESCRIPTION,
      start: signal => this.startForModel(signal),
      instructions: () => [this.instructions, USAGE].filter(text => text !== '').join('\n\n'),
    })
  }

  private toolCount(): number {
    return this.ctx.tools.schemas().filter(({ name }) => name.startsWith(`mcp__${SERVER_NAME}__`)).length
  }

  // ---- Opening ----

  /** Repeat a look until it satisfies a condition. */
  private async waitUntil(condition: () => boolean, signal: AbortSignal): Promise<boolean> {
    const end = Date.now() + this.config.startTimeoutMs
    while (!condition()) {
      if (Date.now() >= end) return false
      await sleep(WAIT_STEP_MS, undefined, { signal })
      await this.look()
    }
    return true
  }

  /** Open the program if it is closed, and wait until the agent can use it. */
  private async open(signal: AbortSignal): Promise<void> {
    await this.look()
    if (this.address === '') {
      if (this.installed === undefined) throw new ExtensionFailure(this.portTaken ? 'port' : 'missing')
      await internals.launch(this.installed.executable, OPEN_ARGS, { [PORT_VARIABLE]: String(this.config.port) })
        .catch((error: unknown) => { throw new ExtensionFailure('start', (error as Error).message) })
      if (!await this.waitUntil(() => this.address !== '', signal)) throw new ExtensionFailure('start')
    }
    if (!await this.waitUntil(() => this.toolCount() > 0, signal)) throw new ExtensionFailure('start', this.connectionProblem)
  }

  /** Make the tools available to a session whose model asked for them. */
  private async startForModel(signal: AbortSignal): Promise<void> {
    await this.ready
    signal.throwIfAborted()
    if (this.toolCount() > 0) return
    this.begin('opening', work => this.open(work))
    const aborted = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => { reject(signal.reason as Error) }, { once: true })
    })
    await Promise.race([this.work?.done, aborted])
    if (this.toolCount() > 0) return
    const reason = this.problem?.code ?? 'busy'
    throw new Error(MODEL_REASONS[reason] ?? `Agent3D is not ready: ${reason}. Tell the user and try again later.`)
  }

  // ---- Actions of the page ----

  /** Start one action unless another is in progress; its result shows in the view. */
  private begin(phase: keyof typeof UNEXPECTED, action: (signal: AbortSignal) => Promise<void>): void {
    if (this.work !== undefined) return
    const cancel = new AbortController()
    const signal = AbortSignal.any([cancel.signal, this.stop.signal])
    this.activity = { phase, percent: 0 }
    this.problem = null
    this.chosenFolder = undefined
    const done = action(signal).catch((error: unknown) => {
      this.problem = cancel.signal.aborted
        ? { code: 'cancelled', detail: '' }
        : error instanceof ExtensionFailure
          ? { code: error.code, detail: error.detail }
          : { code: UNEXPECTED[phase], detail: String(error) }
    }).finally(() => {
      this.activity = null
      this.work = undefined
    })
    this.work = { done, cancel }
  }

  private phase(phase: ExtensionPhase, percent = 0): void {
    this.activity = { phase, percent }
  }

  /** Read what Install would use, keeping the answer for a while. */
  private async lookUpInstaller(signal: AbortSignal): Promise<void> {
    const at = Date.now()
    if (this.config.installer !== undefined && this.config.installer !== '') {
      const file = this.config.installer
      const bytes = (await stat(file).catch(() => undefined))?.size
      this.installer = bytes === undefined
        ? { state: 'unknown', version: '', bytes: 0, at }
        : { state: 'ready', version: internals.releases.asset.exec(basename(file))?.[1] ?? '', bytes, at }
      return
    }
    if (internals.platform !== 'win32') {
      this.installer = { state: 'unsupported', version: '', bytes: 0, at }
      return
    }
    const published = await findInstaller(internals.releases, signal)
    this.installer = published === undefined
      ? { state: 'unpublished', version: '', bytes: 0, at }
      : { state: 'ready', version: published.version, bytes: published.bytes, at, published }
  }

  private async runInstaller(file: string): Promise<void> {
    this.phase('installing')
    const result = await internals.run(file, INSTALL_ARGS)
      .catch((error: unknown) => { throw new ExtensionFailure('installer', (error as Error).message) })
    if (result.code !== 0) throw new ExtensionFailure('installer', result.stderr.trim())
    this.chosenFolder = undefined
    await this.look()
    if (this.installed === undefined) throw new ExtensionFailure('installer', result.stderr.trim())
  }

  private async installProgram(copy: ExtensionQuestionCopy, signal: AbortSignal): Promise<void> {
    await this.lookUpInstaller(signal)
    const { state, published } = this.installer
    if (state === 'unsupported' || state === 'unpublished') throw new ExtensionFailure(state)
    if (published === undefined) {
      if (state !== 'ready') throw new ExtensionFailure('missing', this.config.installer)
      await this.runInstaller(this.config.installer as string)
    } else {
      const folder = await mkdtemp(join(tmpdir(), 'traceagent-extension-'))
      try {
        const file = join(folder, published.name)
        await downloadInstaller(published, file, signal, (percent) => { this.phase('downloading', percent) })
        this.phase('verifying')
        await this.runInstaller(file)
      } finally {
        await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      }
    }
    await this.save({ enabled: true, copy })
    await this.look()
  }

  private async uninstallProgram(signal: AbortSignal): Promise<void> {
    await this.look()
    const { installed, address } = this
    if (installed === undefined) throw new ExtensionFailure('missing')
    if (address !== '' && (await readProject(address, this.config.probeTimeoutMs)).unsaved) throw new ExtensionFailure('unsaved')
    const result = await internals.run(installed.executable, UNINSTALL_ARGS)
      .catch((error: unknown) => { throw new ExtensionFailure('uninstall', (error as Error).message) })
    if (result.code !== 0) throw new ExtensionFailure('uninstall', result.stderr.trim())
    // The program hands the removal to a copy of itself and ends first.
    if (!await this.waitUntil(() => this.installed === undefined, signal)) throw new ExtensionFailure('uninstall')
    await this.save({ ...this.saved, enabled: false })
    await this.look()
  }

  private view(): ExtensionView {
    const { state, version, bytes } = this.installer
    return {
      id: 'agent3d',
      installed: this.installed !== undefined,
      version: this.installed?.version ?? '',
      running: this.address !== '',
      enabled: this.saved.enabled,
      toolCount: this.toolCount(),
      address: this.address,
      project: this.address === '' ? '' : this.project.name,
      installer: { state, version, bytes },
      activity: this.activity,
      problem: this.problem,
    }
  }

  /**
   * Describe every extension. The first call waits for a look at the computer;
   * later ones answer with the last look and start another.
   * @returns the extensions in page order.
   */
  @Remote('listExtensions')
  async listExtensions(): Promise<ExtensionView[]> {
    await this.looked()
    if (this.work === undefined) void this.look()
    if (this.address !== '' && Date.now() - this.project.at >= this.config.projectCacheMs) {
      // Taken now, so that a slow answer is not asked for again meanwhile.
      this.project = { ...this.project, at: Date.now() }
      // A busy program gives no answer in time; the last name stays until one comes.
      void readProject(this.address, this.config.probeTimeoutMs).then(({ name }) => { this.project = { ...this.project, name } }, () => {})
    }
    if (this.installed === undefined && !this.lookingUp && Date.now() - this.installer.at >= this.config.releaseCacheMs) {
      this.lookingUp = true
      void this.lookUpInstaller(this.stop.signal)
        // The page says that the versions could not be read, and the next period asks again.
        .catch(() => { this.installer = { state: 'unknown', version: '', bytes: 0, at: Date.now() } })
        .finally(() => { this.lookingUp = false })
    }
    return [this.view()]
  }

  /**
   * Download the published installer, check it, and run it for the current
   * user. The program is then connected, because installing it from here asks for that.
   * @param input - the extension and the words of its questions.
   * @returns the view with the work started; later views show its progress and its result.
   */
  @Remote('installExtension')
  async installExtension(input: ExtensionConnectInput): Promise<ExtensionView> {
    await this.looked()
    this.begin('downloading', signal => this.installProgram(input.copy, signal))
    return this.view()
  }

  /**
   * Open the program if it is closed and let the agent use it.
   * @param input - the extension and the words of its questions.
   * @returns the view with the work started.
   */
  @Remote('openExtension')
  async openExtension(input: ExtensionConnectInput): Promise<ExtensionView> {
    await this.looked()
    this.begin('opening', async (signal) => {
      const copyChanged = JSON.stringify(this.saved.copy) !== JSON.stringify(input.copy)
      if (!this.saved.enabled || copyChanged) await this.save({ enabled: true, copy: input.copy })
      if (copyChanged) await this.disconnect()
      await this.open(signal)
    })
    return this.view()
  }

  /** Close the connection so the next look opens it with the current words. */
  private async disconnect(): Promise<void> {
    await this.looks
    await this.connection?.close()
    this.connection = undefined
  }

  /**
   * Remove the installed program. The user's projects are outside its folder and stay.
   * @param _input - the extension.
   * @returns the view with the work started.
   */
  @Remote('uninstallExtension')
  async uninstallExtension(_input: ExtensionInput): Promise<ExtensionView> {
    await this.looked()
    this.begin('uninstalling', signal => this.uninstallProgram(signal))
    return this.view()
  }

  /**
   * Take the extension away from the agent without closing or removing the program.
   * @param _input - the extension.
   * @returns the view after the change.
   */
  @Remote('disconnectExtension')
  async disconnectExtension(_input: ExtensionInput): Promise<ExtensionView> {
    await this.looked()
    await this.save({ ...this.saved, enabled: false })
    await this.look()
    return this.view()
  }

  /**
   * Stop a download. An installer that already runs is left to finish.
   * @param _input - the extension.
   * @returns the view after the action stopped, or as it was when it cannot stop.
   */
  @Remote('cancelExtension')
  async cancelExtension(_input: ExtensionInput): Promise<ExtensionView> {
    const { work } = this
    if (work !== undefined && this.activity?.phase === 'downloading') {
      work.cancel.abort()
      await work.done
    }
    return this.view()
  }
}

export default ExtensionManagerGateway
