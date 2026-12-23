/**
 * Visual change proposals (`ctx.changeProposals`): an agent hands over edits instead of making them, the service
 * writes them into a copy of the project, starts the current and the changed version, and captures the same page of
 * both. The user compares them and decides. Applying writes exactly the content that was compared, and only over
 * files that still are what the comparison started from.
 * @module @eddym06/traceagent-change-proposals
 */

import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { z as zod } from 'zod'
import type { Agent } from '@eddym06/traceagent-agent'
import { brandString } from '@eddym06/traceagent-brand'

import type { FsWriteIntent } from '@eddym06/traceagent-fs'
import { taHomePath } from '@eddym06/traceagent-home-paths'
import { boundContextSummary, createUserMessage } from '@eddym06/traceagent-llm'
import type { SandboxExecutionPolicy } from '@eddym06/traceagent-sandbox'
import type {} from '@eddym06/traceagent-sandbox-policy'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-session-projection'
import type {} from '@eddym06/traceagent-shell'
import type { PageCapture } from '@eddym06/traceagent-tool-browser/service'
import { Remote, RemoteError, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import { copyWorkspaceTree, sessionWorkspacePath } from '@eddym06/traceagent-workspace-branch-view'
import { createLimiter, provideDependencies } from './dependencies.ts'
import { describeFiles, isEnvironmentFile, planEdits, projectPath, ProposalEditError } from './edits.ts'
import type { FileChange, ProposalEdit } from './edits.ts'
import { AppStartError, startApp } from './servers.ts'
import type { RunningApp } from './servers.ts'
import { serveFolder } from './static-server.ts'
import { ProposalStore } from './store.ts'
import type { ProposalContent, StoredPicture } from './store.ts'
import type {
  ProposalCapture, ProposalFailure, ProposalFileDiff, ProposalId, ProposalInfo, ProposalList, ProposalSide, ProposalStage,
  ProposalState, ProposalView, ProposalViewName,
} from './types.ts'

export type * from './types.ts'
export { ProposalEditError } from './edits.ts'
export type { ProposalEdit } from './edits.ts'
export { PORT_PLACEHOLDER } from './servers.ts'

declare module '@eddym06/cordis' {
  interface Context {
    changeProposals: ChangeProposalService
  }
}

declare module '@eddym06/traceagent-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The proposal is unknown, or what it needs is no longer kept. */
    'change-proposal/not-found': { readonly id: string }
    /** The proposal is in a state that does not allow the action. */
    'change-proposal/wrong-state': { readonly id: string; readonly state: ProposalState }
  }
}

/** Size of a captured screen in CSS pixels. */
export interface ScreenSize {
  /** Width of the page. */
  readonly width: number
  /** Height of the visible part of the page. */
  readonly height: number
}

/** Plugin config. */
export interface Config {
  /** Folder for copies and finished proposals; `proposals` in the harness home by default. */
  root?: string
  /** Largest project, in bytes without dependencies, that is copied. */
  maxCopyBytes?: number
  /** Folders with build output or caches that a copy leaves out. */
  skipFolders?: string[]
  /** Most file operations at once while a project is copied. */
  copyConcurrency?: number
  /** Longest wait until the app answers, in milliseconds. */
  startTimeoutMs?: number
  /** Longest wait for the page to load, in milliseconds. */
  loadTimeoutMs?: number
  /** Computer screen the page is captured at. */
  desktop?: ScreenSize
  /** Phone screen the page is captured at. */
  mobile?: ScreenSize
  /** Tallest capture in CSS pixels; a longer page is cut. */
  maxPageHeight?: number
  /** A capture over this many bytes is kept as JPEG instead of PNG. */
  maxImageBytes?: number
  /** Decided proposals of a session whose content and pictures are kept. */
  keepDecided?: number
  /** Days after which an untouched proposal is deleted. */
  retentionDays?: number
}

/** How the app is started and which page is compared. */
export interface ProposalApp {
  /** Command that starts it, with `{port}` where the port goes; absent for a project that is only files. */
  readonly command?: string
  /** Folder of the app in the project. */
  readonly directory: string
  /** Path and query of the page. */
  readonly page: string
}

/** What an agent proposes. */
export interface ProposalRequest {
  readonly agent: Agent
  readonly title: string
  readonly summary: string
  readonly edits: readonly ProposalEdit[]
  /** Earlier proposal whose edits these add to. */
  readonly basedOn?: string
  readonly app: ProposalApp
  /** Copy the project's `.env` files, which the user must have allowed. */
  readonly realData: boolean
  readonly signal: AbortSignal
}

/** What the agent learns about the changed page. It cannot see the pictures. */
export interface ProposalPageReport {
  readonly title: string
  readonly url: string
  /** Start of the visible text. */
  readonly text: string
  /** Errors the changed version reports and the current one does not. */
  readonly newErrors: readonly string[]
}

/** A proposal the user can compare. */
export interface ProposalOutcome {
  readonly proposal: ProposalInfo
  readonly page: ProposalPageReport
}

/** A proposal that could not be shown; the message is for the agent. */
export class ProposalBuildError extends Error {
  override readonly name = 'ProposalBuildError'

  constructor(readonly proposal: ProposalInfo, message: string) {
    super(message)
  }
}

/** Failure of one step, before it is recorded on the proposal. */
class StepError extends Error {
  constructor(readonly failure: ProposalFailure) {
    super(failure.detail)
  }
}

/** A text file of the project as it is now. */
interface ProjectFile {
  readonly text: string
  /** Write intent that fails when somebody else wrote the file in the meantime. */
  readonly version: Extract<FsWriteIntent, { kind: 'replaceIfVersion' }>
}

/** One comparison under way. */
interface Build {
  readonly id: ProposalId
  readonly lifetime: AbortController
  /** Whether the user called it off, as opposed to the agent or a shutdown. */
  declined: boolean
}

const SIDES = ['before', 'after'] as const
const VIEWS = ['desktop', 'mobile'] as const
/** Most proposals a session's projection lists. */
const MAX_LISTED = 20

const APPLICABLE: ReadonlySet<ProposalState> = new Set(['ready', 'conflict', 'undone'])
const UNDOABLE: ReadonlySet<ProposalState> = new Set(['applied'])
const BUILDING: ReadonlySet<ProposalState> = new Set(['preparing', 'building'])
const DISCARDABLE: ReadonlySet<ProposalState> = new Set([...APPLICABLE, ...BUILDING, 'failed', 'stale'])

const sideSchema = zod.enum(SIDES)
const listSchema: zod.ZodType<ProposalList> = zod.array(zod.object({
  id: zod.string(),
  basedOn: zod.string().optional(),
  title: zod.string(),
  summary: zod.string(),
  state: zod.enum(['preparing', 'building', 'ready', 'applying', 'applied', 'undone', 'failed', 'discarded', 'stale', 'conflict']),
  stage: zod.enum(['copying', 'starting', 'capturing']).optional(),
  page: zod.string(),
  realData: zod.boolean(),
  files: zod.array(zod.object({ path: zod.string(), kind: zod.enum(['added', 'modified', 'deleted']) })),
  views: zod.array(zod.object({
    name: zod.enum(VIEWS),
    width: zod.number(),
    heights: zod.object({ before: zod.number(), after: zod.number() }),
    changed: zod.number(),
    changedFrom: zod.number().optional(),
  })),
  failure: zod.object({
    code: zod.enum(['copy', 'start', 'capture', 'interrupted', 'write']),
    side: sideSchema.optional(),
    detail: zod.string(),
  }).optional(),
  changedFiles: zod.array(zod.string()).optional(),
})) as unknown as zod.ZodType<ProposalList>

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function named(paths: readonly string[]): string {
  return paths.length > 8 ? `${paths.slice(0, 8).join(', ')} and ${String(paths.length - 8)} more` : paths.join(', ')
}

/** Validate the page an agent names; it is always a page of the app itself. */
function pagePath(page: string): string {
  const path = page.trim() === '' ? '/' : page.trim()
  const url = URL.canParse(path, 'http://localhost') ? new URL(path, 'http://localhost') : undefined
  if (url === undefined || !path.startsWith('/') || url.origin !== 'http://localhost') {
    throw new ProposalEditError(`"${page}" is not a page of the app; give its path, such as /pricing`)
  }
  return `${url.pathname}${url.search}${url.hash}`
}

/** The proposals service. */
export class ChangeProposalService extends TypertRemoteService {
  static inject = ['agents', 'browser', 'fs', 'sessionProjections', 'sessions', 'shell']

  static Config: z<Config> = z.object({
    root: z.string(),
    maxCopyBytes: z.number().min(1).default(512 * 1024 * 1024),
    skipFolders: z.array(z.string()).default([
      '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache', '.angular', '.cache', '.vite', 'coverage',
    ]),
    copyConcurrency: z.number().step(1).min(1).default(32),
    startTimeoutMs: z.number().min(1).default(120_000),
    loadTimeoutMs: z.number().min(1).default(60_000),
    desktop: z.object({ width: z.number().min(1), height: z.number().min(1) }).default({ width: 1280, height: 800 }),
    mobile: z.object({ width: z.number().min(1), height: z.number().min(1) }).default({ width: 390, height: 844 }),
    maxPageHeight: z.number().min(1).default(5_000),
    maxImageBytes: z.number().min(1).default(3 * 1024 * 1024),
    keepDecided: z.number().step(1).min(1).default(10),
    retentionDays: z.number().min(1).default(30),
  })

  private readonly settings: Required<Config>
  private readonly store: ProposalStore
  private readonly workRoot: string
  private readonly builds = new Map<Agent, Build>()
  private readonly running = new Set<Promise<unknown>>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'changeProposals')
    this.settings = { ...config, root: config.root ?? taHomePath('proposals') } as Required<Config>
    this.store = new ProposalStore(join(this.settings.root, 'sessions'))
    this.workRoot = join(this.settings.root, 'work')
    ctx.sessionProjections.register({
      key: 'changeProposals',
      stateVersion: 1,
      stateSchema: listSchema,
      init: () => [],
      apply: (state, event) => {
        if (event.type !== 'proposal/state') return state
        const { proposal } = event.data
        return state.some(({ id }) => id === proposal.id)
          ? state.map(known => known.id === proposal.id ? proposal : known)
          : [...state, proposal].slice(-MAX_LISTED)
      },
      wire: { viewSchema: listSchema, view: state => state },
    })
    ctx.on('agent/created', ({ agent }) => { this.inBackground(this.settle(agent)) })
    ctx.on('agent/disposed', ({ agent }) => { this.builds.get(agent)?.lifetime.abort() })
    ctx.effect(() => async () => {
      for (const { lifetime } of this.builds.values()) lifetime.abort()
      await Promise.allSettled(this.running)
    }, 'change-proposals: running comparisons')
    this.inBackground(this.sweep())
  }

  /**
   * Compare the project with and without some edits, and offer them to the user.
   * @param request - the edits, the app, and the page to show.
   * @returns the proposal once Before and After can be compared. The project is unchanged.
   * @throws {ProposalEditError} when the request cannot be carried out as written; nothing was recorded.
   * @throws {ProposalBuildError} when the comparison failed; the proposal says why.
   */
  async propose(request: ProposalRequest): Promise<ProposalOutcome> {
    const { agent } = request
    if (!this.ctx.agents.roots().includes(agent)) {
      throw new ProposalEditError('only the lead agent can show a proposal; describe the change in your final result instead')
    }
    if (this.builds.has(agent)) throw new ProposalEditError('another proposal is still being prepared; wait for its result')
    if (request.title.trim() === '' || request.summary.trim() === '') throw new ProposalEditError('a proposal needs a title and a summary')
    const known = this.list(agent)
    const build: Build = { id: nextId(known), lifetime: new AbortController(), declined: false }
    this.builds.set(agent, build)
    const work = this.prepare(request, build, known).finally(() => { this.builds.delete(agent) })
    return await this.track(work)
  }

  /**
   * Write a proposal into the project.
   * @param agent - agent of the session.
   * @param id - the proposal.
   * @returns the proposal afterwards: `applied`, `stale` when a file changed since the comparison, or `conflict` when
   *   the project could not be written. In the last two cases the project is as it was.
   */
  @Remote('apply')
  async apply(agent: Agent, id: string): Promise<ProposalInfo> {
    const applied = await this.write(agent, id, 'after')
    if (applied.state === 'applied') {
      // The other versions of the same change were alternatives to this one.
      for (const other of this.list(agent)) {
        if (other.id !== applied.id && APPLICABLE.has(other.state) && this.rootOf(agent, other) === this.rootOf(agent, applied)) {
          await this.drop(agent, other)
        }
      }
      this.tell(agent, `The user applied proposal ${applied.id} ("${applied.title}"). Its edits are now in the project: `
        + `${named(applied.files.map(file => file.path))}. Do not make them again.`, `Applied: ${applied.title}`)
    } else if (applied.state === 'stale') {
      this.tell(agent, `Proposal ${applied.id} ("${applied.title}") could not be applied because the project changed after the comparison: `
        + `${named(applied.changedFiles as string[])}. If the user still wants it, read those files again and propose it anew.`, `Outdated: ${applied.title}`)
    }
    return applied
  }

  /**
   * Take an applied proposal back out of the project.
   * @param agent - agent of the session.
   * @param id - the proposal.
   * @returns the proposal afterwards: `undone`, or still `applied` with the files somebody changed since.
   */
  @Remote('undo')
  async undo(agent: Agent, id: string): Promise<ProposalInfo> {
    const undone = await this.write(agent, id, 'before')
    if (undone.state === 'undone') {
      this.tell(agent, `The user took proposal ${undone.id} ("${undone.title}") back. These files are as they were before it: `
        + `${named(undone.files.map(file => file.path))}.`, `Undone: ${undone.title}`)
    }
    return undone
  }

  /**
   * Turn a proposal down, or call off one that is still being prepared.
   * @param agent - agent of the session.
   * @param id - the proposal.
   * @returns the proposal afterwards.
   */
  @Remote('discard')
  async discard(agent: Agent, id: string): Promise<ProposalInfo> {
    const proposal = this.require(agent, id, DISCARDABLE)
    const build = this.builds.get(agent)
    if (build?.id === proposal.id) {
      build.declined = true
      build.lifetime.abort()
      // The build itself records the end once its servers are gone.
      return { ...proposal, state: 'discarded' }
    }
    const discarded = await this.drop(agent, proposal)
    if (APPLICABLE.has(proposal.state)) {
      this.tell(agent, `The user turned down proposal ${proposal.id} ("${proposal.title}"). The project is unchanged; do not make its edits.`, `Turned down: ${proposal.title}`)
    }
    return discarded
  }

  /**
   * Read one captured page.
   * @param agent - agent of the session.
   * @param id - the proposal.
   * @param side - version of the app.
   * @param view - screen.
   * @returns the picture.
   */
  @Remote('capture')
  async capture(agent: Agent, id: string, side: ProposalSide, view: ProposalViewName): Promise<ProposalCapture> {
    const proposal = this.require(agent, id)
    return await this.store.picture(agent.session.id, proposal.id, side, view) ?? notKept(id)
  }

  /**
   * Read both versions of every file of a proposal.
   * @param agent - agent of the session.
   * @param id - the proposal.
   * @returns the files by path.
   */
  @Remote('files')
  async files(agent: Agent, id: string): Promise<ProposalFileDiff[]> {
    const proposal = this.require(agent, id)
    const { files } = await this.content(agent, proposal)
    return proposal.files.map(file => ({ ...file, ...files.get(file.path) as FileChange }))
  }

  private list(agent: Agent): ProposalList {
    // The constructor registers the key, so its state exists.
    return this.ctx.sessionProjections.stateOf(agent.session, 'changeProposals') as ProposalList
  }

  private require(agent: Agent, id: string, states?: ReadonlySet<ProposalState>): ProposalInfo {
    const proposal = this.list(agent).find(known => known.id === id)
    if (proposal === undefined) return notKept(id)
    if (states !== undefined && !states.has(proposal.state)) {
      throw new RemoteError('change-proposal/wrong-state', `proposal ${id} is ${proposal.state}`, { id, state: proposal.state })
    }
    return proposal
  }

  private async content(agent: Agent, proposal: ProposalInfo): Promise<ProposalContent> {
    return await this.store.content(agent.session.id, proposal.id) ?? notKept(proposal.id)
  }

  private rootOf(agent: Agent, proposal: ProposalInfo): ProposalId {
    const parent = this.list(agent).find(({ id }) => id === proposal.basedOn)
    return parent === undefined ? proposal.basedOn ?? proposal.id : this.rootOf(agent, parent)
  }

  /** Record one transition; everything a client shows comes from it. */
  private record(agent: Agent, proposal: ProposalInfo): ProposalInfo {
    agent.session.append('proposal/state', { proposal }, { ignorable: true })
    return proposal
  }

  private tell(agent: Agent, text: string, summary: string): void {
    // Injected, not woken: the user decided, and whether there is more to do is theirs to say.
    agent.inject(createUserMessage({
      content: [{ type: 'text', text }],
      source: { kind: 'plugin', plugin: 'change-proposals', form: 'notice', summary: boundContextSummary(summary) },
    }))
  }

  private track<T>(work: Promise<T>): Promise<T> {
    const settled = work.then(() => undefined, () => undefined).then(() => { this.running.delete(settled) })
    this.running.add(settled)
    return work
  }

  private inBackground(work: Promise<void>): void {
    this.track(work).catch((error: unknown) => {
      this.ctx.logger.warn('change proposals: earlier proposals could not be tidied up: %s', error)
    })
  }

  private async drop(agent: Agent, proposal: ProposalInfo): Promise<ProposalInfo> {
    const discarded = this.record(agent, { ...withoutProgress(proposal), state: 'discarded' })
    await this.store.remove(agent.session.id, proposal.id)
    return discarded
  }

  /** Bring a reopened session's proposals to a state somebody can act on. */
  private async settle(agent: Agent): Promise<void> {
    for (const proposal of this.list(agent)) {
      const { state } = proposal
      if (BUILDING.has(state)) {
        this.record(agent, { ...withoutProgress(proposal), state: 'failed', failure: { code: 'interrupted', detail: '' } })
      } else if (state === 'applying') {
        // Some files may already be written; applying again accepts both contents.
        this.record(agent, { ...proposal, state: 'conflict', failure: { code: 'interrupted', detail: '' } })
      } else if (APPLICABLE.has(state) && await this.store.content(agent.session.id, proposal.id) === undefined) {
        // A copied session has the parent's log and not its files.
        this.record(agent, { ...proposal, state: 'failed', failure: { code: 'interrupted', detail: '' } })
      }
    }
  }

  /** Delete what earlier processes left behind and what is too old to matter. */
  private async sweep(): Promise<void> {
    for (const name of await readdir(this.workRoot).catch(() => [])) {
      if (!isAlive(Number.parseInt(name, 10))) await removeFolder(join(this.workRoot, name))
    }
    await this.store.removeOlderThan(Date.now() - this.settings.retentionDays * 86_400_000)
  }

  private async prepare(request: ProposalRequest, build: Build, known: ProposalList): Promise<ProposalOutcome> {
    const { agent } = request
    const root = await realpath(await sessionWorkspacePath(this.ctx.get('workspaceBranchViews'), agent.session))
    if (contains(root, this.settings.root)) {
      throw new ProposalEditError('this project folder holds TraceAgent\'s own data, so it cannot be copied; open the folder of the app itself')
    }
    const page = pagePath(request.app.page)
    const directory = projectPath(root, request.app.directory)
    const start = await this.startingPoint(agent, root, request.basedOn)
    const files = await planEdits(root, request.edits, start, path => this.readText(root, path))
    let proposal: ProposalInfo = {
      id: build.id,
      ...request.basedOn === undefined ? {} : { basedOn: brandString<ProposalId>(request.basedOn) },
      title: request.title.trim(),
      summary: request.summary.trim(),
      state: 'preparing',
      stage: 'copying',
      page,
      realData: request.realData,
      files: describeFiles(files),
      views: [],
    }
    const advance = (stage: ProposalStage): void => { proposal = this.record(agent, { ...proposal, state: 'building', stage }) }
    this.record(agent, proposal)
    const signal = AbortSignal.any([request.signal, build.lifetime.signal])
    const work = join(this.workRoot, `${String(process.pid)}-${randomUUID()}`)
    try {
      const pair = await this.compare({ ...request, app: { ...request.app, page, directory }, signal }, root, files, work, advance)
      signal.throwIfAborted()
      await this.store.save(agent.session.id, build.id, { root, files }, pair.pictures)
      proposal = this.record(agent, { ...withoutProgress(proposal), state: 'ready', views: pair.views })
      await this.forgetDecided(agent, known)
      return { proposal, page: pair.page }
    } catch (error) {
      if (build.declined) {
        await this.drop(agent, proposal)
        throw new ProposalBuildError(proposal, 'the user called this proposal off; do not make its edits')
      }
      const failure: ProposalFailure = signal.aborted
        ? { code: 'interrupted', detail: '' }
        // Commands may print a stored value, and the agent reads this text.
        : error instanceof StepError ? { ...error.failure, detail: this.ctx.sessions.filteredText(error.failure.detail) }
          : { code: 'copy', detail: messageOf(error) }
      // Without pictures the user can still read what the edits would have been.
      await Promise.allSettled([this.store.save(agent.session.id, build.id, { root, files }, [])])
      proposal = this.record(agent, { ...withoutProgress(proposal), state: 'failed', failure })
      request.signal.throwIfAborted()
      throw new ProposalBuildError(proposal, explain(failure))
    } finally {
      await removeFolder(work)
    }
  }

  /** Files an adjusted proposal already changes, as long as the project still is what they were made for. */
  private async startingPoint(agent: Agent, root: string, basedOn: string | undefined): Promise<ReadonlyMap<string, FileChange>> {
    if (basedOn === undefined) return new Map()
    const parent = this.list(agent).find(({ id }) => id === basedOn)
    const open = parent !== undefined && APPLICABLE.has(parent.state)
    const content = open ? await this.store.content(agent.session.id, parent.id) : undefined
    if (content === undefined) throw new ProposalEditError(`${basedOn} is not an open proposal; leave based_on out and give all the edits`)
    for (const [path, { before }] of content.files) {
      if (await this.readText(root, path) !== before) {
        throw new ProposalEditError(`${path} changed since ${basedOn} was made; read it again and propose the change without based_on`)
      }
    }
    return content.files
  }

  private async compare(
    request: ProposalRequest, root: string, files: ReadonlyMap<string, FileChange>, work: string, advance: (stage: ProposalStage) => void,
  ): Promise<{ pictures: StoredPicture[]; views: ProposalView[]; page: ProposalPageReport }> {
    const folders = { before: join(work, 'before'), after: join(work, 'after') }
    const policy = this.policyOf(request.agent)
    // A confined command must not reach the project through a shared file.
    await this.copyBoth(request, root, folders, files, policy === undefined || policy.mode === 'danger-full-access')
    request.signal.throwIfAborted()
    advance('starting')
    const captures = await this.captureBoth(request, folders, policy, () => { advance('capturing') })
    const views = await Promise.all(VIEWS.map(async (name): Promise<ProposalView> => {
      const [before, after] = [captures.before[name], captures.after[name]]
      const { changed, from } = await this.ctx.browser.manager.compare(before, after)
      return {
        name,
        width: after.width,
        heights: { before: before.height, after: after.height },
        changed,
        ...from === undefined ? {} : { changedFrom: Math.round(from * Math.max(before.height, after.height)) },
      }
    }))
    const { title, url, text, errors } = captures.after.desktop
    return {
      views,
      pictures: SIDES.flatMap(side => VIEWS.map((view) => {
        const { mediaType, image } = captures[side][view]
        return { side, view, mediaType, image }
      })),
      page: { title, url, text, newErrors: errors.filter(error => !captures.before.desktop.errors.includes(error)) },
    }
  }

  private policyOf(agent: Agent): SandboxExecutionPolicy | undefined {
    return this.ctx.get('sandboxPolicy')?.resolve({ session: agent.session })
  }

  private async copyBoth(
    request: ProposalRequest, root: string, folders: Record<ProposalSide, string>, files: ReadonlyMap<string, FileChange>, share: boolean,
  ): Promise<void> {
    const { signal } = request
    const limiter = createLimiter(this.settings.copyConcurrency)
    const skipped = new Set(this.settings.skipFolders)
    const exclude = (path: string, kind: 'dir' | 'file' | 'symlink'): boolean =>
      kind === 'dir' ? skipped.has(basename(path)) : !request.realData && isEnvironmentFile(basename(path))
    await mkdir(dirname(folders.before), { recursive: true, mode: 0o700 })
    await Promise.all(SIDES.map(async (side) => {
      const { entries } = await copyWorkspaceTree(root, folders[side], undefined, undefined, {
        limiter, exclude, maxBytes: this.settings.maxCopyBytes,
      })
      signal.throwIfAborted()
      const directories = entries.filter(entry => entry.kind === 'dir').map(entry => entry.path)
      await provideDependencies(root, folders[side], directories, { limiter, share, signal })
      // Both copies get their content from the plan, so the comparison starts from exactly what applying checks for.
      for (const [path, change] of files) {
        const target = join(folders[side], path)
        const content = change[side]
        if (content === null) await rm(target, { force: true })
        else {
          await mkdir(dirname(target), { recursive: true })
          await writeFile(target, content)
        }
      }
    }))
  }

  /** Capture both versions at once, or one after the other when the app insists on one port. */
  private async captureBoth(
    request: ProposalRequest, folders: Record<ProposalSide, string>, policy: SandboxExecutionPolicy | undefined, started: () => void,
  ): Promise<Record<ProposalSide, Record<ProposalViewName, PageCapture>>> {
    const start = (side: ProposalSide): Promise<RunningApp> => this.start(request, folders[side], policy)
    const shoot = (side: ProposalSide, app: RunningApp): Promise<Record<ProposalViewName, PageCapture>> => this.shoot(request, side, app)
    const [before, after] = await Promise.allSettled(SIDES.map(start))
    const apps = [before, after].flatMap(result => result?.status === 'fulfilled' ? [result.value] : [])
    try {
      const [first, second] = apps
      if (first !== undefined && second !== undefined && first.port !== second.port) {
        started()
        const [current, changed] = await Promise.all([shoot('before', first), shoot('after', second)])
        return { before: current, after: changed }
      }
    } finally {
      await Promise.all(apps.map(app => app.stop()))
    }
    for (const [index, result] of [before, after].entries()) {
      if (result?.status === 'rejected' && !(result.reason instanceof AppStartError && result.reason.portTaken)) {
        throw startFailure(result.reason, SIDES[index] as ProposalSide)
      }
    }
    const alone = async (side: ProposalSide): Promise<Record<ProposalViewName, PageCapture>> => {
      const app = await start(side).catch((error: unknown) => { throw startFailure(error, side) })
      try {
        started()
        return await shoot(side, app)
      } finally {
        await app.stop()
      }
    }
    return { before: await alone('before'), after: await alone('after') }
  }

  private async start(request: ProposalRequest, folder: string, policy: SandboxExecutionPolicy | undefined): Promise<RunningApp> {
    const cwd = join(folder, request.app.directory)
    const { command } = request.app
    if (command === undefined) {
      const server = await serveFolder(cwd)
      return { origin: server.origin, port: Number(new URL(server.origin).port), output: () => '', stop: () => server.close() }
    }
    return await startApp({
      shell: this.ctx.shell,
      command,
      cwd,
      // The app writes caches and build output, but only into its own copy.
      sandboxPolicy: policy === undefined
        ? undefined
        : { ...policy, workspaceRoot: folder, mode: policy.mode === 'read-only' ? 'workspace-write' : policy.mode },
      timeoutMs: this.settings.startTimeoutMs,
      signal: request.signal,
    })
  }

  private async shoot(request: ProposalRequest, side: ProposalSide, app: RunningApp): Promise<Record<ProposalViewName, PageCapture>> {
    const url = `${app.origin}${request.app.page}`
    const take = (view: ProposalViewName): Promise<PageCapture> => this.ctx.browser.manager.capture({
      url,
      screen: { ...this.settings[view], mobile: view === 'mobile' },
      maxHeight: this.settings.maxPageHeight,
      maxImageBytes: this.settings.maxImageBytes,
      timeoutMs: this.settings.loadTimeoutMs,
      signal: request.signal,
    })
    const fail = (reason: string): StepError => {
      const printed = app.output()
      return new StepError({ code: 'capture', side, detail: `${request.app.page} ${reason}${printed === '' ? '' : `\n${printed}`}` })
    }
    let pages: Record<ProposalViewName, PageCapture>
    try {
      const [desktop, mobile] = await Promise.all([take('desktop'), take('mobile')])
      pages = { desktop, mobile }
    } catch (error) {
      request.signal.throwIfAborted()
      throw fail(`could not be captured: ${messageOf(error)}`)
    }
    const { status } = pages.desktop
    if (status !== undefined && status >= 400) throw fail(`answered with error ${String(status)}`)
    return pages
  }

  private async forgetDecided(agent: Agent, known: ProposalList): Promise<void> {
    const decided = known.filter(({ state }) => state === 'applied' || state === 'undone' || state === 'stale' || state === 'failed')
    for (const { id } of decided.slice(0, -this.settings.keepDecided)) await this.store.remove(agent.session.id, id)
  }

  private async readText(root: string, path: string): Promise<string | null> {
    return (await this.readFile(root, path))?.text ?? null
  }

  private async readFile(root: string, path: string): Promise<ProjectFile | undefined> {
    await assertPlainPath(root, path)
    const target = await this.ctx.fs.resolve(path, { cwd: root })
    const info = await this.ctx.fs.stat(target)
    if (info === undefined) return undefined
    const bytes = Buffer.from(await this.ctx.fs.readBytes(target, undefined, this.settings.maxCopyBytes))
    const text = bytes.toString('utf8')
    if (!Buffer.from(text).equals(bytes)) throw new ProposalEditError(`${path} is not a text file`)
    return { text, version: { kind: 'replaceIfVersion', version: info.version } }
  }

  /**
   * Write one side of a proposal over the other. Every file must hold one of the two, so a second try after an
   * interruption finishes the job, and nothing anybody else wrote is lost.
   */
  private async write(agent: Agent, id: string, side: ProposalSide): Promise<ProposalInfo> {
    const from = side === 'after' ? APPLICABLE : UNDOABLE
    const { root, files } = await this.content(agent, this.require(agent, id, from))
    // Asked again and claimed without a wait in between, so a second press finds a proposal that is being written.
    const { failure: _failure, changedFiles: _changedFiles, ...proposal } = this.require(agent, id, from)
    this.record(agent, { ...proposal, state: 'applying' })
    const written: { path: string; previous: string | null }[] = []
    try {
      const current = new Map<string, ProjectFile | undefined>()
      for (const path of files.keys()) current.set(path, await this.readFile(root, path))
      const changedFiles = [...files].filter(([path, { before, after }]) => {
        const text = current.get(path)?.text ?? null
        return text !== before && text !== after
      }).map(([path]) => path)
      if (changedFiles.length > 0) {
        return this.record(agent, { ...proposal, state: side === 'after' ? 'stale' : 'applied', changedFiles })
      }
      for (const [path, change] of files) {
        const found = current.get(path)
        const previous = found?.text ?? null
        if (previous === change[side]) continue
        await this.writeFile(agent, root, path, change[side], found?.version ?? { kind: 'createIfAbsent' })
        written.push({ path, previous })
      }
      return this.record(agent, { ...proposal, state: side === 'after' ? 'applied' : 'undone' })
    } catch (error) {
      const lost: string[] = []
      for (const { path, previous } of written.reverse()) {
        await this.writeFile(agent, root, path, previous).catch(() => { lost.push(path) })
      }
      const detail = `${messageOf(error)}${lost.length === 0 ? '' : `\nThese files could not be put back: ${named(lost)}`}`
      return this.record(agent, { ...proposal, state: side === 'after' ? 'conflict' : 'applied', failure: { code: 'write', detail } })
    }
  }

  private async writeFile(agent: Agent, root: string, path: string, content: string | null, expected?: FsWriteIntent): Promise<void> {
    const target = await this.ctx.fs.resolve(path, { cwd: root })
    // The user asked for this write, so a session that keeps its agent read-only does not stop it; the folder does.
    const policy: SandboxExecutionPolicy = { mode: 'workspace-write', workspaceRoot: root, sessionId: agent.session.id }
    if (content !== null) {
      await this.ctx.fs.writeBytes(target, Buffer.from(content), expected, undefined, policy)
      return
    }
    await this.ctx.fs.remove(target, expected?.kind === 'replaceIfVersion' ? { version: expected.version } : undefined, undefined, policy)
  }
}

/** Drop the fields a proposal only has on its way to a decision. */
function withoutProgress(proposal: ProposalInfo): ProposalInfo {
  const { stage: _stage, ...rest } = proposal
  return rest
}

/** Refuse a path through a link: writing it in a copy could reach a file outside the copy. */
async function assertPlainPath(root: string, path: string): Promise<void> {
  let current = root
  for (const part of path.split('/')) {
    current = join(current, part)
    const info = await lstat(current).catch(() => undefined)
    if (info?.isSymbolicLink() === true) throw new ProposalEditError(`${path} goes through a link and cannot be part of a proposal`)
  }
}

function nextId(known: ProposalList): ProposalId {
  return brandString<ProposalId>(`p${String(Math.max(0, ...known.map(({ id }) => Number(id.slice(1)))) + 1)}`)
}

function notKept(id: string): never {
  throw new RemoteError('change-proposal/not-found', `proposal ${id} is not kept any more`, { id })
}

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !/^(?:[A-Za-z]:|[\\/])/.test(path))
}

function startFailure(error: unknown, side: ProposalSide): StepError {
  return new StepError({ code: 'start', side, detail: messageOf(error) })
}

function explain({ code, side, detail }: ProposalFailure): string {
  const version = side === undefined ? '' : side === 'before' ? ' of the project as it is' : ' with your edits'
  switch (code) {
    case 'start':
      return `The app${version} did not start in its copy: ${detail}`
    case 'capture':
      return `The page${version} could not be shown: ${detail}`
    case 'interrupted':
      return 'The comparison was interrupted before it finished.'
    default:
      return `The project could not be copied: ${detail}`
  }
}

function isAlive(pid: number): boolean {
  if (!(pid > 0)) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Remove a copy; what a slow process still holds open is swept when TraceAgent starts again. */
async function removeFolder(path: string): Promise<void> {
  await Promise.allSettled([rm(path, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })])
}

export default ChangeProposalService
