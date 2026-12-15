/**
 * Process-local provider for the background-job capability seam
 * (`ctx.jobs`). It keeps every record in memory and hands out fresh
 * snapshots, never live state.
 *
 * Registrations outlive producer and controller fibers. Agent or service
 * disposal cancels live work and awaits compliant producers; a throwing
 * teardown cancel force-fails only the record and reports a possible orphan.
 * @module @eddym06/traceagent-jobs-local
 */

import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { Agent } from '@eddym06/traceagent-agent'
import { AnonymousEntries, ScopedLayers, scopeOf } from '@eddym06/traceagent-scope'
import type { ScopeLayer } from '@eddym06/traceagent-scope'
import { deadline, timeoutOf } from '@eddym06/traceagent-timeout'
import { JobRegistry, JobId } from '@eddym06/traceagent-jobs'
import type {
  InterruptedJob, JobDoneListener, JobKind, JobOutcome, JobPeek, JobRead, JobSnapshot, JobStart, JobStatus,
  JobsChangedListener,
} from '@eddym06/traceagent-jobs'

/** Timeout code that distinguishes a bounded wait from caller cancellation. */
export const TASK_WAIT_TIMEOUT = 'TASK_WAIT_TIMEOUT'

/** Default maximum number of active jobs in one exact-owner bucket. */
const DEFAULT_MAX_CONCURRENT_TASKS_PER_OWNER = 10

/** Default characters of output retained per job for the viewer. */
const DEFAULT_OUTPUT_RETENTION_CHARS = 512 * 1024

/** Default characters of a job's last output recorded when the process stops in an orderly way. */
const DEFAULT_JOURNAL_TAIL_CHARS = 4000

/** Default days an unclaimed journal record is kept. */
const DEFAULT_JOURNAL_RETENTION_DAYS = 14

/** Configuration for the process-local job registry. */
export interface Config {
  /**
   * Maximum `running` plus `stopping` jobs per exact owner or in the shared unowned bucket;
   * omission defaults to 10.
   */
  maxConcurrentJobsPerOwner?: number
  /**
   * Characters of output retained per job for the human output viewer; omission
   * defaults to 524288. Output the model has not read yet is never trimmed.
   */
  outputRetentionChars?: number
  /**
   * Directory where each running job leaves a small record, so a restart can tell the
   * session which jobs it interrupted. Omission keeps nothing across processes.
   */
  journalDir?: string
  /** Characters of a job's last output recorded when the process stops in an orderly way; omission defaults to 4000. */
  journalTailChars?: number
  /** Days an unclaimed record is kept before it is deleted; omission defaults to 14. */
  journalRetentionDays?: number
}

/** One job record in the journal directory. */
interface JournalEntry extends InterruptedJob {
  /** Process that started the job; a live process still owns the record. */
  pid: number
}

/** Whether a process with this id is running. */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error: unknown) {
    // EPERM means the process exists but belongs to another user; only ESRCH means it ended.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The registry's mutable per-job record (never handed out — see {@link LocalJobRegistry.snapshot}). */
interface TrackedTask {
  id: JobId
  kind: JobKind
  label: string
  outputLimitBytes: number | undefined
  service: true | undefined
  /** Exact lifecycle owner; session-id authorization is derived from it. */
  owner: Agent | undefined
  cancel: (reason?: string) => void
  readOutput: (() => string) | undefined
  status: JobStatus
  detail: string | undefined
  output: string | undefined
  /**
   * Everything a stream producer has printed, pulled out of its single consuming
   * cursor. The model's `read` takes the slice after {@link teeRead}; the human
   * viewer's `peek` takes all of it, so neither starves the other.
   */
  tee: string
  /** Index into {@link tee} the model has consumed up to. */
  teeRead: number
  /** Characters trimmed off the front of {@link tee} to stay within the retention bound. */
  teeDropped: number
  startedAt: number
  finishedAt: number | undefined
  reported: boolean
  /** True once teardown recorded the job as interrupted; its journal record is kept for the next process. */
  interrupted?: true
  /** Resolves once the terminal snapshot is recorded and listeners notified. */
  settled: Promise<void>
  /** Resolver for {@link settled}, called by the first effective settlement. */
  markSettled: () => void
  /** Live waits; settlement with a waiter marks the job reported. */
  waiters: number
  /** Removable resolvers for live waits; timeout/abort unregister before the job settles. */
  waitResolvers: Set<() => void>
}

/** True for the three terminal {@link JobStatus} values. */
function isTerminal(status: JobStatus): boolean {
  return status === 'completed' || status === 'killed' || status === 'failed'
}

/**
 * One scope's contributions: the job controllers attached from it and the
 * completion listeners registered there. Both tables are anonymous because a
 * contribution is identified by its own disposer, never by a name a second
 * registrant could shadow.
 */
class JobLayer implements ScopeLayer {
  readonly controllers = new AnonymousEntries<symbol>()
  readonly listeners = new AnonymousEntries<JobDoneListener>()
  readonly changed = new AnonymousEntries<JobsChangedListener>()

  isEmpty(): boolean {
    return this.controllers.isEmpty() && this.listeners.isEmpty() && this.changed.isEmpty()
  }
}

/**
 * The in-memory `jobs` registry. See the Service Definition contract in
 * `@eddym06/traceagent-jobs` for the ownership, isolation, and lifecycle
 * semantics this implementation honors.
 */
export class LocalJobRegistry extends JobRegistry {
  static Config: z<Config> = z.object({
    maxConcurrentJobsPerOwner: z.number()
      .step(1)
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .default(DEFAULT_MAX_CONCURRENT_TASKS_PER_OWNER),
    outputRetentionChars: z.number()
      .step(1)
      .min(1024)
      .max(Number.MAX_SAFE_INTEGER)
      .default(DEFAULT_OUTPUT_RETENTION_CHARS),
    journalDir: z.string(),
    journalTailChars: z.number().step(1).min(0).max(1_000_000).default(DEFAULT_JOURNAL_TAIL_CHARS),
    journalRetentionDays: z.number().min(0).default(DEFAULT_JOURNAL_RETENTION_DAYS),
  })

  /** Schemastery-defaulted active-job limit. */
  private readonly maxConcurrentJobsPerOwner: number
  private readonly outputRetentionChars: number
  private readonly journalDir: string | undefined
  private readonly journalTailChars: number
  /** Journal files of this process's jobs, by job; records an orderly stop turned into interruptions stay. */
  private readonly journalFiles = new Map<JobId, string>()
  private store = new Map<JobId, TrackedTask>()
  private counters = new Map<string, number>()
  /**
   * Surfaces and listeners layered by the scope that registered them, in the
   * tools-registry shape: a contribution files into its registering context's
   * scope, and a read unions the global layer with the reader's scope chain.
   *
   * The registry is one process-wide instance serving every composition, so a
   * flat table would answer a per-owner question process-wide: one preset's
   * job controls would hold `start()` open for an agent whose own composition
   * loads none, and one settlement would reach every preset's notice listener.
   * Layers make both reads owner-relative. Nothing derives a cache from a
   * layer, so change notification is a no-op.
   */
  private readonly layers = new ScopedLayers<JobLayer>(() => new JobLayer(), () => {})
  private listenersClosed = false
  /** Owner agents with attached scope cleanup, mapped to the exact disposer. */
  private ownerCleanups = new Map<Agent, () => Promise<void> | void>()
  /** Service context used by detached settlement continuations and teardown. */
  private readonly selfCtx: Context

  constructor(ctx: Context, config: Config) {
    super(ctx)
    // Schemastery validates and fills the default before constructing the service.
    this.maxConcurrentJobsPerOwner = (config as Required<Config>).maxConcurrentJobsPerOwner
    this.outputRetentionChars = (config as Required<Config>).outputRetentionChars
    this.journalDir = config.journalDir
    this.journalTailChars = (config as Required<Config>).journalTailChars
    this.selfCtx = ctx
    if (this.journalDir !== undefined) this.sweepJournal((config as Required<Config>).journalRetentionDays)
    ctx.effect(() => () => this.disposeAll(), 'jobs teardown')
  }

  start(spec: JobStart): JobId {
    if (!this.servesOwner(spec.owner)) {
      throw new Error('background jobs unavailable: no job controller serves this agent (load @eddym06/traceagent-tool-jobs in its composition)')
    }
    if (spec.kind.length === 0) throw new Error('invalid job kind: expected a non-empty string')
    if (spec.label.length === 0) throw new Error('invalid job label: expected a non-empty string')
    if (spec.outputLimitBytes !== undefined
      && (!Number.isSafeInteger(spec.outputLimitBytes) || spec.outputLimitBytes <= 0)) {
      throw new Error(`invalid outputLimitBytes: expected a positive safe integer, got ${JSON.stringify(spec.outputLimitBytes)}`)
    }
    if (spec.owner !== undefined) this.ensureOwnerCleanup(spec.owner)

    const active = this.activeTaskCount(spec.owner)
    if (active >= this.maxConcurrentJobsPerOwner) {
      throw new Error(
        `background job limit reached for this owner (limit: ${this.maxConcurrentJobsPerOwner}); use job_kill to stop an unneeded job, wait for it to finish, then retry`,
      )
    }

    const hooks = spec.run()
    const count = (this.counters.get(spec.kind) ?? 0) + 1
    this.counters.set(spec.kind, count)
    const id = JobId(`${spec.kind}-${count}`)

    let markSettled!: () => void
    const settled = new Promise<void>((resolve) => { markSettled = resolve })
    const job: TrackedTask = {
      id,
      kind: spec.kind,
      label: spec.label,
      outputLimitBytes: spec.outputLimitBytes,
      service: spec.service,
      owner: spec.owner,
      cancel: hooks.cancel.bind(hooks),
      readOutput: hooks.readOutput?.bind(hooks),
      status: 'running',
      detail: undefined,
      output: undefined,
      tee: '',
      teeRead: 0,
      teeDropped: 0,
      startedAt: spec.startedAt ?? Date.now(),
      finishedAt: undefined,
      reported: false,
      settled,
      markSettled,
      waiters: 0,
      waitResolvers: new Set(),
    }
    this.store.set(id, job)
    this.writeJournal(job)

    void hooks.done.then(
      (outcome) => { this.settle(job, outcome) },
      (error: unknown) => {
        // Contain a producer contract violation (`done` rejected) so cleanup and waiters cannot hang.
        this.selfCtx.logger.warn(`jobs: job ${job.id} producer done promise rejected (producer contract violation): ${String(error)}`)
        this.settle(job, { status: 'failed', detail: String(error) })
      },
    )
    // Registration is complete and cannot fail from here, so the visible set
    // has genuinely changed.
    this.notifyChanged(job.owner)
    return id
  }

  list(caller?: Agent): JobSnapshot[] {
    const session = caller?.id
    return [...this.store.values()]
      .filter(job => job.owner === undefined || job.owner.id === session || this.leads(caller, job.owner))
      .map(job => this.snapshot(job))
  }

  get(id: JobId, caller?: Agent): JobSnapshot {
    const job = this.expect(id)
    this.assertAccess(job, caller)
    return this.snapshot(job)
  }

  read(id: JobId, caller?: Agent): JobRead {
    const job = this.expect(id)
    this.assertAccess(job, caller)
    let text: string
    if (job.readOutput !== undefined) {
      this.pump(job)
      text = job.tee.slice(job.teeRead)
      job.teeRead = job.tee.length
      this.trimTee(job)
    } else {
      text = isTerminal(job.status) ? job.output ?? '' : ''
    }
    if (isTerminal(job.status)) job.reported = true
    return { text, snapshot: this.snapshot(job) }
  }

  peek(id: JobId, caller?: Agent): JobPeek {
    const job = this.expect(id)
    this.assertAccess(job, caller)
    let text: string
    if (job.readOutput !== undefined) {
      this.pump(job)
      text = job.tee
    } else {
      text = isTerminal(job.status) ? job.output ?? '' : ''
    }
    return { text, omitted: job.teeDropped, snapshot: this.snapshot(job) }
  }

  /** Move what the producer printed since its last pull into the shared tee. */
  private pump(job: TrackedTask): void {
    const chunk = job.readOutput?.() ?? ''
    if (chunk !== '') job.tee += chunk
  }

  /** Drop already-consumed output from the front once the tee passes its bound; unread output is never dropped. */
  private trimTee(job: TrackedTask): void {
    const excess = job.tee.length - this.outputRetentionChars
    if (excess <= 0) return
    const drop = Math.min(excess, job.teeRead)
    job.tee = job.tee.slice(drop)
    job.teeRead -= drop
    job.teeDropped += drop
  }

  kill(id: JobId, caller?: Agent, reason?: string): 'requested' | 'already-finished' {
    const job = this.expect(id)
    this.assertAccess(job, caller)
    if (isTerminal(job.status)) {
      job.reported = true
      return 'already-finished'
    }
    // Cancel first so a throw leaves both lifecycle and notice state unchanged.
    job.cancel(reason)
    job.status = 'stopping'
    job.reported = true
    this.notifyChanged(job.owner)
    return 'requested'
  }

  async wait(id: JobId, timeoutMs: number, caller?: Agent, signal?: AbortSignal): Promise<JobSnapshot> {
    const job = this.expect(id)
    this.assertAccess(job, caller)
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error(`invalid wait timeout: expected a positive number of milliseconds, got ${JSON.stringify(timeoutMs)}`)
    }
    if (!isTerminal(job.status)) {
      if (signal?.aborted) throw new Error('wait aborted')
      // Abort removes the waiter synchronously so same-tick settlement cannot
      // suppress a notice for a wait that will reject.
      job.waiters += 1
      let counted = true
      const uncount = (): void => {
        if (!counted) return
        counted = false
        job.waiters -= 1
      }
      try {
        // The scoped deadline distinguishes a successful wait timeout from
        // caller cancellation and clears its timer on every exit.
        using d = deadline(signal, timeoutMs, TASK_WAIT_TIMEOUT)
        await new Promise<void>((resolve, reject) => {
          const onSettled = (): void => {
            job.waitResolvers.delete(onSettled)
            d.signal.removeEventListener('abort', onAbort)
            resolve()
          }
          const onAbort = (): void => {
            job.waitResolvers.delete(onSettled)
            // A settled job cannot reach here: settlement releases every waiter
            // before it announces completion, and each released waiter detaches
            // this listener in the same synchronous span, so nothing that reacts
            // to a settlement can abort a wait the settlement already owed.
            if (timeoutOf(d.signal, TASK_WAIT_TIMEOUT) !== undefined) {
              resolve()
            } else {
              uncount()
              reject(new Error('wait aborted'))
            }
          }
          job.waitResolvers.add(onSettled)
          d.signal.addEventListener('abort', onAbort, { once: true })
        })
      } finally {
        uncount()
      }
    }
    if (isTerminal(job.status)) job.reported = true
    return this.snapshot(job)
  }

  onJobDone(listener: JobDoneListener): () => void {
    return this.layers.effect(
      this.ctx,
      layer => layer.listeners.append(listener),
      { label: 'jobs.onJobDone()' },
    )
  }

  onJobsChanged(listener: JobsChangedListener): () => void {
    return this.layers.effect(
      this.ctx,
      layer => layer.changed.append(listener),
      { label: 'jobs.onJobsChanged()' },
    )
  }

  attachController(name: string): () => void {
    // One token per call keeps duplicate labels independently disposable.
    const token = Symbol(name)
    return this.layers.effect(
      this.ctx,
      layer => layer.controllers.append(token),
      { label: 'jobs.attachController()' },
    )
  }

  /**
   * Whether an attached job controller can collect and stop work owned by
   * `owner`. The global layer holds every controller attached from an unscoped
   * context — a host composition's own controls — and therefore serves every
   * owner; a scoped controller serves exactly the agents composed under it.
   * @param owner - the job's owner, or undefined for unowned work.
   * @returns whether some reachable controller serves the owner.
   */
  private servesOwner(owner?: Agent): boolean {
    if (!this.layers.global.controllers.isEmpty()) return true
    return this.layers.chainLayers(owner === undefined ? undefined : scopeOf(owner.ctx))
      .some(layer => !layer.controllers.isEmpty())
  }

  /** Count authoritative active records for one exact owner or the shared unowned bucket. */
  private activeTaskCount(owner: Agent | undefined): number {
    let count = 0
    for (const job of this.store.values()) {
      if (job.owner === owner && (job.status === 'running' || job.status === 'stopping')) count += 1
    }
    return count
  }

  /**
   * The completion listeners that own `owner`'s notices: the global layer's
   * first, then each scoped layer along the owner's chain. A listener outside
   * that chain belongs to another composition and must not deliver, or the
   * owner reads one notice per mounted preset.
   * @param owner - the settled job's owner, or undefined for unowned work.
   * @returns the listeners to notify, in registration order per layer.
   */
  private *listenersFor(owner?: Agent): IterableIterator<JobDoneListener> {
    yield* this.layers.global.listeners.values()
    const scope = owner === undefined ? undefined : scopeOf(owner.ctx)
    for (const layer of this.layers.chainLayers(scope)) yield* layer.listeners.values()
  }

  /** Look up a job or fail loud. */
  private expect(id: JobId): TrackedTask {
    const job = this.store.get(id)
    if (job === undefined) throw new Error(`unknown job ${id}`)
    return job
  }

  /**
   * The isolation fence: a job with an owner is reachable only by callers
   * whose session id matches (`!== undefined` semantics — an unowned job is
   * open, and a no-agent caller can never match an owned one).
   */
  private assertAccess(job: TrackedTask, caller?: Agent): void {
    if (job.owner !== undefined && job.owner.id !== caller?.id && !this.leads(caller, job.owner)) {
      throw new Error(`job ${job.id} belongs to another session`)
    }
  }

  /**
   * Whether `leader` deployed `agent`, directly or through intermediate agents.
   * A leader may read, wait for and stop the jobs of everything it deployed;
   * agents that merely coexist stay fenced from each other.
   */
  private leads(leader: Agent | undefined, agent: Agent): boolean {
    if (leader === undefined) return false
    const agents = this.selfCtx.get('agents')
    if (agents === undefined) return false
    const seen = new Set<Agent>()
    for (let current: Agent | undefined = agent; current !== undefined && !seen.has(current);) {
      seen.add(current)
      if (agents.isOwnedBy(current.id, leader)) return true
      const child: Agent = current
      current = agents.list().find(candidate => agents.isOwnedBy(child.id, candidate))
    }
    return false
  }

  /** Project a fresh read-only snapshot from the mutable record. */
  private snapshot(job: TrackedTask): JobSnapshot {
    const ownerSession = job.owner?.id
    return {
      id: job.id,
      kind: job.kind,
      label: job.label,
      ...job.outputLimitBytes !== undefined ? { outputLimitBytes: job.outputLimitBytes } : {},
      ...job.service === true ? { service: true as const } : {},
      ...ownerSession !== undefined ? { ownerSession } : {},
      status: job.status,
      ...job.detail !== undefined ? { detail: job.detail } : {},
      startedAt: job.startedAt,
      ...job.finishedAt !== undefined ? { finishedAt: job.finishedAt } : {},
      reported: job.reported,
    }
  }

  /**
   * The change observers that own `owner`'s updates, resolved exactly like
   * {@link listenersFor}: the global layer — a host composition's own carrier,
   * which serves every owner — then each scoped layer along the owner's chain.
   * An observer outside that chain belongs to another composition and would
   * otherwise be told about agents it does not compose.
   * @param owner - the owner whose visible set moved, or undefined for unowned work.
   * @returns the observers to notify, in registration order per layer.
   */
  private *changedFor(owner?: Agent): IterableIterator<JobsChangedListener> {
    yield* this.layers.global.changed.values()
    const scope = owner === undefined ? undefined : scopeOf(owner.ctx)
    for (const layer of this.layers.chainLayers(scope)) yield* layer.changed.values()
  }

  /**
   * Announce that one owner's visible set changed. Each listener is contained
   * so an observer cannot break a lifecycle commit that already happened.
   */
  private notifyChanged(owner: Agent | undefined): void {
    for (const listener of this.changedFor(owner)) {
      try {
        listener(owner)
      } catch (error: unknown) {
        this.selfCtx.logger.warn(`jobs: onJobsChanged listener threw: ${String(error)}`)
      }
    }
  }

  /**
   * Record the first terminal outcome, release waiters, then announce
   * completion. First-wins preserves a teardown force-failure against late
   * producer settlement. Pending waits mark the job reported before listeners
   * run. Completion is announced last because a reporter may open a model turn
   * synchronously: every other observer of this settlement must already have
   * seen the committed record.
   */
  private settle(job: TrackedTask, outcome: JobOutcome): void {
    if (isTerminal(job.status)) return
    this.forgetJournal(job)
    job.status = outcome.status
    job.detail = outcome.detail
    job.output = outcome.output
    job.finishedAt = Date.now()
    if (job.waiters > 0) job.reported = true
    const snapshot = this.snapshot(job)
    const waitResolvers = [...job.waitResolvers]
    job.waitResolvers.clear()
    for (const resolveWait of waitResolvers) resolveWait()
    job.markSettled()
    this.notifyChanged(job.owner)
    if (this.listenersClosed) return
    for (const listener of this.listenersFor(job.owner)) {
      try {
        const returned = listener(snapshot, job.owner)
        void Promise.resolve(returned).catch((error: unknown) => {
          this.selfCtx.logger.warn(`jobs: onJobDone listener rejected for ${job.id}: ${String(error)}`)
        })
      } catch (error: unknown) {
        this.selfCtx.logger.warn(`jobs: onJobDone listener threw for ${job.id}: ${String(error)}`)
      }
    }
  }

  /**
   * Attach one awaited cleanup through the exact owner's scope. This survives
   * producer reloads and joins agent quiescence; the retained disposer lets
   * service teardown detach the cross-fiber effect. Fails when the registry is
   * absent or the owner is not its currently registered instance.
   */
  private ensureOwnerCleanup(owner: Agent): void {
    const ownerId = owner.id
    const agents = this.selfCtx.get('agents')
    if (agents === undefined) {
      throw new Error('background job ownership requires the agent registry (load @eddym06/traceagent-agent)')
    }
    if (agents.get(ownerId) !== owner) {
      throw new Error(`agent "${ownerId}" is not the registered agent instance (background job owner must be live)`)
    }
    if (this.ownerCleanups.has(owner)) return
    // Record only after attach succeeds; a disposing scope rejects new effects.
    const detach = owner.ctx.effect(() => async () => {
      this.ownerCleanups.delete(owner)
      await this.disposeOwned(owner)
    }, 'jobs.ownerCleanup()')
    this.ownerCleanups.set(owner, detach)
  }

  /** Cancel, await terminal records, and drop every job owned by one exact agent lifecycle. */
  private async disposeOwned(owner: Agent): Promise<void> {
    const owned = [...this.store.values()].filter(job => job.owner === owner)
    this.cancelForTeardown(owned, 'owner disposed')
    await Promise.all(owned.map(job => job.settled))
    for (const job of owned) this.store.delete(job.id)
    // Removal is the one visible-set change no per-job record carries, so it
    // must be announced here or an observer keeps the dropped rows forever.
    if (owned.length > 0) this.notifyChanged(owner)
  }

  /**
   * Close listeners, cancel live jobs, await settlement, and detach owner
   * effects. Throwing cancels are force-failed to avoid teardown deadlock.
   */
  private async disposeAll(): Promise<void> {
    // The flag is the whole guard: each layer entry's undo belongs to the fiber
    // that registered it, so this service may not drop them on its own way out.
    this.listenersClosed = true
    const all = [...this.store.values()]
    this.cancelForTeardown(all, 'jobs service disposed')
    await Promise.all(all.map(job => job.settled))
    // Distinct owners whose records just disappeared. A change observer files
    // into the layer of the context that registered it, so a consumer mounted
    // outside this service — the api-proxy carrier registers from the mux
    // stream — is still reachable here. Without this it keeps the rows it last
    // received after a registry reload.
    const emptied = new Set(all.map(job => job.owner))
    this.store.clear()
    for (const owner of emptied) this.notifyChanged(owner)
    // Detach cross-fiber owner effects after the shared store is quiescent.
    const ownerCleanups = [...this.ownerCleanups.values()]
    this.ownerCleanups.clear()
    await Promise.all(ownerCleanups.map(cleanup => Promise.resolve(cleanup())))
  }

  /** The journal directory of one session, or `undefined` when no journal is kept or the job has no owner. */
  private sessionJournal(session: string | undefined): string | undefined {
    return this.journalDir === undefined || session === undefined ? undefined : join(this.journalDir, session)
  }

  /** Leave a record that a job started, so a later process can report it if this one ends first. */
  private writeJournal(job: TrackedTask): void {
    const dir = this.sessionJournal(job.owner?.id)
    if (dir === undefined) return
    const file = join(dir, `${process.pid}-${job.id}.json`)
    const entry: JournalEntry = {
      pid: process.pid, id: job.id, kind: job.kind, label: job.label, startedAt: job.startedAt,
      ...job.service ? { service: true } : {},
    }
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(file, JSON.stringify(entry))
      this.journalFiles.set(job.id, file)
    } catch (error: unknown) {
      // The journal only improves what a restart can report; the job runs without it.
      this.selfCtx.logger.warn(`jobs: cannot record ${job.id} in the journal: ${String(error)}`)
    }
  }

  /** Remove the record of a job that ended while this process ran, except one an orderly stop interrupted. */
  private forgetJournal(job: TrackedTask): void {
    const file = this.journalFiles.get(job.id)
    this.journalFiles.delete(job.id)
    if (file === undefined || job.interrupted) return
    rmSync(file, { force: true })
  }

  /** Mark a job the teardown is about to stop, with the end of what it printed, so the session can be told. */
  private recordInterruption(job: TrackedTask): void {
    const file = this.journalFiles.get(job.id)
    if (file === undefined) return
    job.interrupted = true
    try {
      this.pump(job)
      const tail = job.tee.slice(-this.journalTailChars)
      const entry: JournalEntry = {
        pid: process.pid, id: job.id, kind: job.kind, label: job.label, startedAt: job.startedAt,
        interruptedAt: Date.now(),
        ...job.service ? { service: true } : {},
        ...tail === '' ? {} : { outputTail: tail },
      }
      writeFileSync(file, JSON.stringify(entry))
    } catch (error: unknown) {
      // The record written at start still says the job was running when this process ended.
      this.selfCtx.logger.warn(`jobs: cannot record the interruption of ${job.id}: ${String(error)}`)
    }
  }

  /** Delete records nobody claimed within the retention period. */
  private sweepJournal(retentionDays: number): void {
    const root = this.journalDir
    if (root === undefined) return
    const oldest = Date.now() - retentionDays * 86_400_000
    try {
      for (const session of readdirSync(root)) {
        const dir = join(root, session)
        for (const name of readdirSync(dir)) {
          const file = join(dir, name)
          if (statSync(file).mtimeMs < oldest) rmSync(file, { force: true })
        }
      }
    } catch (error: unknown) {
      // A missing directory means nothing was ever recorded; any other failure leaves old records for the next start.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.selfCtx.logger.warn(`jobs: cannot sweep the journal: ${String(error)}`)
    }
  }

  override interrupted(owner: Agent): InterruptedJob[] {
    const dir = this.sessionJournal(owner.id)
    if (dir === undefined) return []
    const found: InterruptedJob[] = []
    try {
      for (const name of readdirSync(dir)) {
        const file = join(dir, name)
        const { pid, ...entry } = JSON.parse(readFileSync(file, 'utf8')) as JournalEntry
        // A record without an orderly stop belongs to a process that may still be running.
        if (entry.interruptedAt === undefined && processAlive(pid)) continue
        rmSync(file, { force: true })
        found.push(entry)
      }
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.selfCtx.logger.warn(`jobs: cannot read the journal: ${String(error)}`)
    }
    return found.sort((a, b) => a.startedAt - b.startedAt)
  }

  /**
   * Cancel jobs during teardown with per-job containment. A throwing cancel
   * force-fails the record and reports a possible orphan; a cancel that returns
   * without settling remains indistinguishable from a slow stop and may stall.
   */
  private cancelForTeardown(jobs: TrackedTask[], reason: string): void {
    for (const job of jobs) {
      if (isTerminal(job.status)) continue
      // Teardown cancellation is a kill without a caller, so it claims the
      // terminal report the same way `kill()` does. Nothing will read a notice
      // for a job whose owner or service is being destroyed, and a waking
      // reporter would spend a model request per teardown layer. This is
      // decided before the producer runs: the force-failure below settles the
      // record too, so a throwing cancel must not be the one path that
      // announces an unreported completion into a disposing owner.
      job.reported = true
      this.recordInterruption(job)
      try {
        job.cancel(reason)
        job.status = 'stopping'
        // Teardown reaches settlement only after the producer releases, which a
        // slow stop can defer; announcing the transition here is what keeps an
        // observer from showing `running` for that whole window.
        this.notifyChanged(job.owner)
      } catch (error: unknown) {
        const detail = `cancel threw during teardown; work may be orphaned: ${String(error)}`
        this.selfCtx.logger.warn(`jobs: cancel of ${job.id} threw during teardown; job record forced failed and work may be orphaned: ${String(error)}`)
        this.settle(job, { status: 'failed', detail })
      }
    }
  }
}

export default LocalJobRegistry
