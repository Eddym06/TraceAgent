/**
 * Pure projection of the cached catalogs onto requested models. Each axis
 * score is the share of the source catalog the model equals or beats, because
 * index points, Elo, BenchLM scores, tokens per second, and prices share no
 * scale. BenchLM only fills a reasoning or code axis the others leave empty.
 * @module @eddym06/traceagent-api-model-benchmarks/profiles
 */

import { effortOf, indexNames, linkModel, type Linkable, type NameIndex } from './match.ts'
import type { AnalysisRow, BenchRow, RouterRow } from './sources.ts'
import type { BenchmarkAxes, BenchmarkAxis, BenchmarkModelRef, BenchmarkProfile, BenchmarkVariant } from './types.ts'

type AnalysisEntry = Linkable & { readonly row: AnalysisRow }
type RouterEntry = Linkable & { readonly row: RouterRow }
type BenchEntry = Linkable & { readonly row: BenchRow }

/** Every catalog, indexed once per refresh. */
export interface Catalog {
  readonly analysis: NameIndex<AnalysisEntry>
  readonly router: NameIndex<RouterEntry>
  readonly routerById: ReadonlyMap<string, RouterRow>
  readonly bench: NameIndex<BenchEntry>
  /** Ascending published values the axis scores are ranked against. */
  readonly scales: {
    readonly intelligence: readonly number[]
    readonly codeElo: readonly number[]
    readonly speed: readonly number[]
    readonly price: readonly number[]
    readonly benchReasoning: readonly number[]
    readonly benchCoding: readonly number[]
  }
}

const intelligenceOf = (row: AnalysisRow): number | undefined => row.evaluations?.artificial_analysis_intelligence_index ?? undefined

const speedOf = (row: AnalysisRow): number | undefined => {
  const value = row.performance_v3?.mean_output_tokens_per_second ?? row.performance?.median_output_tokens_per_second
  return value != null && value > 0 ? value : undefined
}

/** Three input tokens per output token, the usual agent request mix. */
const blended = (input: number | undefined, output: number | undefined): number | undefined =>
  input === undefined || output === undefined ? undefined : (3 * input + output) / 4

const sorted = (values: readonly (number | undefined)[]): number[] =>
  values.filter((value): value is number => value !== undefined).sort((a, b) => a - b)

/**
 * Index the catalogs and precompute the axis scales.
 * @param analysis - Artificial Analysis rows; empty without a key.
 * @param router - OpenRouter rows.
 * @param bench - BenchLM rows.
 * @returns the lookup structure.
 */
export function buildCatalog(
  analysis: readonly AnalysisRow[], router: readonly RouterRow[], bench: readonly BenchRow[] = [],
): Catalog {
  return {
    analysis: indexNames(analysis.map(row => ({
      creator: row.model_creator.slug ?? row.model_creator.name,
      names: [row.name, row.slug],
      row,
    }))),
    router: indexNames(router.map(row => ({
      creator: row.id.slice(0, Math.max(0, row.id.indexOf('/'))),
      names: [row.name.replace(/^[^:]+:\s+/, ''), row.id.slice(row.id.indexOf('/') + 1)],
      row,
    }))),
    routerById: new Map(router.map(row => [row.id, row])),
    bench: indexNames(bench.map(row => ({ creator: row.creator, names: [row.name, row.slug], row }))),
    scales: {
      intelligence: sorted(analysis.length === 0 ? router.map(row => row.intelligence) : analysis.map(intelligenceOf)),
      codeElo: sorted(router.map(row => row.codeElo)),
      speed: sorted(analysis.map(speedOf)),
      price: sorted(router.map(row => blended(row.input, row.output))),
      benchReasoning: sorted(bench.map(row => row.reasoning)),
      benchCoding: sorted(bench.map(row => row.coding)),
    },
  }
}

/** Share of the ascending scale at or below `value`. */
function share(scale: readonly number[], value: number): number {
  const above = scale.findIndex(entry => entry > value)
  return scale.length === 0 ? 0 : (above === -1 ? scale.length : above) / scale.length
}

const axis = (score: number, raw: number, source: BenchmarkAxis['source']): BenchmarkAxis =>
  ({ score: Math.round(Math.min(1, Math.max(0, score)) * 1000) / 1000, raw, source })

/** Context windows are placed on a logarithmic scale between 8K and 2M tokens. */
const contextScore = (tokens: number): number => Math.log2(tokens / 8000) / Math.log2(2_000_000 / 8000)

function sharedAxes(catalog: Catalog, router: RouterRow | undefined, analysis: AnalysisRow | undefined): BenchmarkAxes {
  const routerPrice = blended(router?.input, router?.output)
  const price = routerPrice ?? blended(
    analysis?.pricing?.price_1m_input_tokens ?? undefined, analysis?.pricing?.price_1m_output_tokens ?? undefined)
  return {
    ...router?.codeElo === undefined ? {} : { code: axis(share(catalog.scales.codeElo, router.codeElo), router.codeElo, 'design-arena') },
    ...price === undefined || catalog.scales.price.length === 0 ? {} : {
      economy: axis(price === 0 ? 1 : 1 - share(catalog.scales.price, price), price, routerPrice === undefined ? 'artificial-analysis' : 'openrouter'),
    },
    ...router?.context === undefined || router.context <= 0 ? {} : { context: axis(contextScore(router.context), router.context, 'openrouter') },
  }
}

function reasoningAxis(catalog: Catalog, value: number | undefined): BenchmarkAxes {
  return value === undefined ? {} : { reasoning: axis(share(catalog.scales.intelligence, value), value, 'artificial-analysis') }
}

function analysisVariants(catalog: Catalog, rows: readonly AnalysisRow[], router: RouterRow | undefined): BenchmarkVariant[] {
  const byEffort = new Map<string, AnalysisRow>()
  const newestFirst = [...rows].sort((a, b) => (b.release_date ?? '').localeCompare(a.release_date ?? ''))
  for (const row of newestFirst) {
    const effort = effortOf(row.name)
    if (!byEffort.has(effort)) byEffort.set(effort, row)
  }
  return [...byEffort].flatMap(([effort, row]) => {
    const speed = speedOf(row)
    const axes: BenchmarkAxes = {
      ...reasoningAxis(catalog, intelligenceOf(row) ?? router?.intelligence),
      ...speed === undefined ? {} : { speed: axis(share(catalog.scales.speed, speed), speed, 'artificial-analysis') },
      ...sharedAxes(catalog, router, row),
    }
    return Object.keys(axes).length === 0 ? [] : [{ effort, label: row.name, axes }]
  })
}

/** Fill the reasoning and code axes no other source published, preferring the entry of the same level. */
function withBench(catalog: Catalog, variant: BenchmarkVariant, rows: readonly BenchRow[]): BenchmarkVariant {
  const row = rows.find(entry => effortOf(entry.name) === variant.effort)
    ?? rows.find(entry => effortOf(entry.name) === 'default')
    ?? rows[0]
  if (row === undefined) return variant
  const { reasoning, code } = variant.axes
  return {
    ...variant,
    axes: {
      ...variant.axes,
      ...reasoning !== undefined || row.reasoning === undefined
        ? {}
        : { reasoning: axis(share(catalog.scales.benchReasoning, row.reasoning), row.reasoning, 'benchlm') },
      ...code !== undefined || row.coding === undefined
        ? {}
        : { code: axis(share(catalog.scales.benchCoding, row.coding), row.coding, 'benchlm') },
    },
  }
}

/**
 * Link one requested model to the catalogs.
 * @param catalog - indexed catalogs.
 * @param ref - the advertised model.
 * @param aliases - configured `model id` to catalog display name overrides.
 * @returns the profile, or undefined when no source covers the model.
 */
export function profileOf(
  catalog: Catalog, ref: BenchmarkModelRef, aliases: Readonly<Record<string, string>>,
): BenchmarkProfile | undefined {
  const alias = aliases[ref.model]
  const model = alias ?? ref.model
  const name = alias ?? ref.name
  const routerLink = linkModel(catalog.router, ref.provider, model, name)
  const free = ref.model.endsWith(':free')
  const router = catalog.routerById.get(ref.model)
    ?? routerLink?.rows.find(entry => entry.row.id.endsWith(':free') === free)?.row
    ?? routerLink?.rows[0]?.row
  const vendor = router === undefined ? ref.provider : router.id.slice(0, Math.max(0, router.id.indexOf('/')))
  const link = linkModel(catalog.analysis, vendor, model, name)
  let variants = link === undefined ? [] : analysisVariants(catalog, link.rows.map(entry => entry.row), router)
  if (variants.length === 0 && router !== undefined) {
    const axes: BenchmarkAxes = { ...reasoningAxis(catalog, router.intelligence), ...sharedAxes(catalog, router, undefined) }
    if (Object.keys(axes).length > 0) variants = [{ effort: 'default', label: router.name, axes }]
  }
  const benchLink = linkModel(catalog.bench, vendor, model, name)
  const bench = benchLink?.rows.map(entry => entry.row) ?? []
  if (variants.length === 0 && bench[0] !== undefined) variants = [{ effort: 'default', label: bench[0].name, axes: {} }]
  variants = variants.map(variant => withBench(catalog, variant, bench)).filter(variant => Object.keys(variant.axes).length > 0)
  if (variants.length === 0) return undefined
  const match = alias !== undefined ? 'alias'
    : link?.match ?? (catalog.routerById.has(ref.model) ? 'name' : routerLink?.match ?? benchLink?.match ?? 'name')
  return { provider: ref.provider, model: ref.model, match, variants }
}
