/** Wire types of the `modelBenchmarks` Remote namespace. */

/** Organisation whose measurement or list price produced one axis. */
export type BenchmarkSource = 'artificial-analysis' | 'design-arena' | 'openrouter' | 'benchlm'

/** One radar axis: a position within the cached catalog plus the published value. */
export interface BenchmarkAxis {
  /** Position within the cached catalog, from 0 (lowest) to 1 (best). */
  readonly score: number
  /** Value as published: index points, Elo, a BenchLM 0-100 score, tokens per second, USD per million tokens, or context tokens. */
  readonly raw: number
  readonly source: BenchmarkSource
}

/** The five radar axes; an absent axis means no source publishes it for this model. */
export interface BenchmarkAxes {
  readonly reasoning?: BenchmarkAxis
  readonly code?: BenchmarkAxis
  readonly speed?: BenchmarkAxis
  readonly economy?: BenchmarkAxis
  readonly context?: BenchmarkAxis
}

/** Measurements of one model at one reasoning level. */
export interface BenchmarkVariant {
  /** `default` when the source names no level, otherwise `none`, `reasoning`, or the level name. */
  readonly effort: string
  /** Name the source gives this entry, shown so a reader can check the link. */
  readonly label: string
  readonly axes: BenchmarkAxes
}

/** One advertised model the caller wants linked to benchmark data. */
export interface BenchmarkModelRef {
  readonly provider: string
  readonly model: string
  readonly name: string
}

/** Benchmark data linked to one requested model. */
export interface BenchmarkProfile {
  readonly provider: string
  readonly model: string
  /** `name` matched the whole name, `undated` ignored a release date, `alias` came from configuration. */
  readonly match: 'name' | 'undated' | 'alias'
  /** At least one entry. */
  readonly variants: readonly BenchmarkVariant[]
}

/** Freshness of one upstream catalog. */
export interface BenchmarkSourceStatus {
  /** `ready` has cached rows; `missing-key` and `error` have none for that reason. */
  readonly state: 'ready' | 'missing-key' | 'error' | 'empty'
  readonly models: number
  readonly fetchedAt?: string
  /** Latest refresh failure; cached rows stay in use. */
  readonly message?: string
}

/** Answer to one lookup. */
export interface BenchmarkSnapshot {
  /** Only requested models that some source covers. */
  readonly profiles: readonly BenchmarkProfile[]
  readonly artificialAnalysis: BenchmarkSourceStatus
  readonly openRouter: BenchmarkSourceStatus
  /** Fallback source for the reasoning and code axes. */
  readonly benchLm: BenchmarkSourceStatus
  /** Credential reference holding the Artificial Analysis key. */
  readonly credentialRef: string
  readonly keyConfigured: boolean
  /** A background refresh is running; asking again later returns newer rows. */
  readonly refreshing: boolean
}
