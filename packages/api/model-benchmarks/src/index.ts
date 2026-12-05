/**
 * Model benchmark service, exposed as the `modelBenchmarks` Remote namespace.
 *
 * It keeps the whole Artificial Analysis language-model catalog, the public
 * OpenRouter catalog, and BenchLM's category scores in one cache file under the TraceAgent home, answers
 * lookups from that file at once, and refreshes it in the background when it
 * is older than `ttlHours`. The Artificial Analysis key is resolved per
 * lookup through `ctx.credentials` and never stored by this package.
 * @module @eddym06/traceagent-api-model-benchmarks
 */

import { readFile } from 'node:fs/promises'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { writeFileAtomic } from '@eddym06/traceagent-atomic-write'
import { credentialRef } from '@eddym06/traceagent-credentials'
import { taCachePath } from '@eddym06/traceagent-home-paths'
import { Remote, RemoteError, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import { z as wire } from 'zod'
import { buildCatalog, profileOf, type Catalog } from './profiles.ts'
import {
  analysisRows, benchRows, readAnalysis, readBenchLm, readRouter, routerRows,
  type AnalysisRow, type BenchRow, type RouterRow,
} from './sources.ts'
import type { BenchmarkModelRef, BenchmarkSnapshot, BenchmarkSourceStatus } from './types.ts'

export type * from './types.ts'

declare module '@eddym06/cordis' {
  interface Context {
    /** Host owner of the `modelBenchmarks` Remote namespace. */
    modelBenchmarks: ModelBenchmarks
  }
}

/** Deployment settings; every field defaults. */
export interface Config {
  /** Age after which a cached catalog is read again. */
  readonly ttlHours?: number
  /** Wait after a failed read before trying again. */
  readonly retryMinutes?: number
  /** Ceiling on one whole refresh. */
  readonly timeoutMs?: number
  /** Most Artificial Analysis pages one refresh may request. */
  readonly maxPages?: number
  /** Largest number of models one lookup may name. */
  readonly maxModels?: number
  /** Credential reference holding the Artificial Analysis key. */
  readonly credential?: string
  /** Artificial Analysis language-model endpoint. */
  readonly artificialAnalysisUrl?: string
  /** OpenRouter public model list. */
  readonly openRouterUrl?: string
  /** BenchLM model file, licensed for non-commercial use; empty leaves BenchLM out. */
  readonly benchLmUrl?: string
  /** Cache file; empty selects `cache/model-benchmarks/catalog.json` in the TraceAgent home. */
  readonly cacheFile?: string
  /** Manual links from a provider model id to a catalog display name. */
  readonly aliases?: Record<string, string>
}

type ResolvedConfig = Required<Config>

interface Cached<T> {
  readonly fetchedAt: string
  readonly rows: readonly T[]
}

interface Slot<T> {
  data?: Cached<T>
  failure?: { readonly at: number; readonly message: string }
}

const cacheSchema = wire.object({
  version: wire.literal(1),
  artificialAnalysis: wire.object({ fetchedAt: wire.string(), rows: analysisRows }).optional(),
  openRouter: wire.object({ fetchedAt: wire.string(), rows: routerRows }).optional(),
  benchLm: wire.object({ fetchedAt: wire.string(), rows: benchRows }).optional(),
})

const refsSchema = wire.array(wire.object({
  provider: wire.string().max(200), model: wire.string().max(300), name: wire.string().max(300),
}))

/** Host service backing `ctx.remote.modelBenchmarks`. */
export class ModelBenchmarks extends TypertRemoteService {
  static Config: z<Config> = z.object({
    ttlHours: z.number().min(1).default(24),
    retryMinutes: z.number().min(1).default(15),
    timeoutMs: z.natural().min(1000).default(60_000),
    maxPages: z.natural().min(1).max(50).default(10),
    maxModels: z.natural().min(1).default(5000),
    credential: z.string().default('ARTIFICIAL_ANALYSIS_API_KEY'),
    artificialAnalysisUrl: z.string().default('https://artificialanalysis.ai/api/v2/language/models/free'),
    openRouterUrl: z.string().default('https://openrouter.ai/api/v1/models'),
    benchLmUrl: z.string().default('https://benchlm.ai/data/models.json'),
    cacheFile: z.string().default(''),
    aliases: z.dict(z.string()).default({}),
  })

  private readonly config: ResolvedConfig
  private readonly analysis: Slot<AnalysisRow> = {}
  private readonly router: Slot<RouterRow> = {}
  private readonly bench: Slot<BenchRow> = {}
  private catalog: Catalog | undefined
  private loaded: Promise<void> | undefined
  private running: Promise<void> | undefined
  private readonly lifetime = new AbortController()

  /**
   * @param ctx - Host context; a credential provider is optional.
   * @param config - deployment settings.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'modelBenchmarks')
    this.config = ModelBenchmarks.Config(config) as ResolvedConfig
    credentialRef(this.config.credential)
    ctx.effect(() => () => { this.lifetime.abort() }, 'model-benchmarks: cancel catalog reads')
  }

  /**
   * Link advertised models to cached benchmark data.
   * @param models - models to link, at most `maxModels`.
   * @param refresh - read the upstream catalogs now and wait for the result.
   * @returns profiles for covered models and the freshness of each source.
   * @throws RemoteError when the request is invalid.
   */
  @Remote
  async lookup(models: readonly BenchmarkModelRef[], refresh: boolean): Promise<BenchmarkSnapshot> {
    const parsed = refsSchema.max(this.config.maxModels).safeParse(models)
    if (!parsed.success) {
      throw new RemoteError('gateway/bad-request', 'invalid payload for modelBenchmarks.lookup', { issues: parsed.error.issues })
    }
    await (this.loaded ??= this.load())
    const key = await this.key()
    const due = refresh || this.due(this.router) || this.benchDue() || (key !== undefined && this.due(this.analysis))
    if (due) this.running ??= this.refresh(key, refresh).finally(() => { this.running = undefined })
    const empty = [this.analysis, this.router, this.bench].every(slot => slot.data === undefined)
    if (this.running !== undefined && (refresh || empty)) await this.running
    const catalog = this.catalog ??= buildCatalog(
      this.analysis.data?.rows ?? [], this.router.data?.rows ?? [],
      this.config.benchLmUrl === '' ? [] : this.bench.data?.rows ?? [])
    return {
      profiles: parsed.data.flatMap(ref => profileOf(catalog, ref, this.config.aliases) ?? []),
      artificialAnalysis: this.status(this.analysis, key === undefined),
      openRouter: this.status(this.router, false),
      benchLm: this.status(this.bench, false),
      credentialRef: this.config.credential,
      keyConfigured: key !== undefined,
      refreshing: this.running !== undefined,
    }
  }

  private status<T>(slot: Slot<T>, keyless: boolean): BenchmarkSourceStatus {
    const message = slot.failure?.message
    const state = slot.data !== undefined ? 'ready' : message !== undefined ? 'error' : keyless ? 'missing-key' : 'empty'
    return {
      state,
      models: slot.data?.rows.length ?? 0,
      ...slot.data === undefined ? {} : { fetchedAt: slot.data.fetchedAt },
      ...message === undefined ? {} : { message },
    }
  }

  private due<T>(slot: Slot<T>): boolean {
    if (slot.failure !== undefined && Date.now() - slot.failure.at < this.config.retryMinutes * 60_000) return false
    if (slot.data === undefined) return true
    return Date.now() - Date.parse(slot.data.fetchedAt) >= this.config.ttlHours * 3_600_000
  }

  private benchDue(): boolean {
    return this.config.benchLmUrl !== '' && this.due(this.bench)
  }

  private async key(): Promise<string | undefined> {
    const resolved = await this.ctx.get('credentials')?.resolve(credentialRef(this.config.credential))
    return resolved?.value
  }

  private file(): string {
    return this.config.cacheFile === '' ? taCachePath('model-benchmarks', 'catalog.json') : this.config.cacheFile
  }

  private async load(): Promise<void> {
    let text: string
    try {
      text = await readFile(this.file(), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      // A truncated or hand-edited cache is only a copy of upstream data; the next refresh rewrites it.
      return
    }
    const cache = cacheSchema.safeParse(value)
    if (!cache.success) return
    if (cache.data.artificialAnalysis !== undefined) this.analysis.data = cache.data.artificialAnalysis
    if (cache.data.openRouter !== undefined) this.router.data = cache.data.openRouter
    if (cache.data.benchLm !== undefined) this.bench.data = cache.data.benchLm
  }

  private async refresh(key: string | undefined, forced: boolean): Promise<void> {
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(this.config.timeoutMs)])
    const read = async <T>(slot: Slot<T>, wanted: boolean, rows: () => Promise<T[]>): Promise<boolean> => {
      if (!wanted) return false
      try {
        slot.data = { fetchedAt: new Date().toISOString(), rows: await rows() }
        delete slot.failure
        return true
      } catch (error) {
        slot.failure = { at: Date.now(), message: error instanceof Error ? error.message : String(error) }
        return false
      }
    }
    const changed = await Promise.all([
      read(this.router, forced || this.due(this.router), () => readRouter({ url: this.config.openRouterUrl, signal, fetch })),
      read(this.bench, this.config.benchLmUrl !== '' && (forced || this.due(this.bench)), () =>
        readBenchLm({ url: this.config.benchLmUrl, signal, fetch })),
      read(this.analysis, key !== undefined && (forced || this.due(this.analysis)), () =>
        readAnalysis({ url: this.config.artificialAnalysisUrl, signal, fetch }, key ?? '', this.config.maxPages)),
    ])
    if (!changed.includes(true) || this.lifetime.signal.aborted) return
    this.catalog = undefined
    await writeFileAtomic(this.file(), `${JSON.stringify({
      version: 1,
      ...this.analysis.data === undefined ? {} : { artificialAnalysis: this.analysis.data },
      ...this.router.data === undefined ? {} : { openRouter: this.router.data },
      ...this.bench.data === undefined ? {} : { benchLm: this.bench.data },
    })}\n`, { mode: 0o600, dirMode: 0o700 })
  }
}

export default ModelBenchmarks
