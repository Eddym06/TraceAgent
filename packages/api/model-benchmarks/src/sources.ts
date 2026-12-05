/**
 * Upstream readers. Every response is validated here, at the wire. Artificial
 * Analysis rows are cached verbatim; the other catalogs are reduced.
 * @module @eddym06/traceagent-api-model-benchmarks/sources
 */

import { z } from 'zod'

const number = z.number().nullable().optional()

const analysisRow = z.looseObject({
  name: z.string(),
  slug: z.string(),
  release_date: z.string().nullable().optional(),
  model_creator: z.looseObject({ name: z.string(), slug: z.string().nullable().optional() }),
  evaluations: z.looseObject({ artificial_analysis_intelligence_index: number }).nullable().optional(),
  pricing: z.looseObject({ price_1m_input_tokens: number, price_1m_output_tokens: number }).nullable().optional(),
  performance: z.looseObject({ median_output_tokens_per_second: number }).nullable().optional(),
  performance_v3: z.looseObject({ mean_output_tokens_per_second: number }).nullable().optional(),
})

const analysisPage = z.looseObject({
  data: z.array(analysisRow),
  pagination: z.looseObject({ has_more: z.boolean() }).optional(),
})

const routerRow = z.looseObject({
  id: z.string(),
  name: z.string(),
  context_length: number,
  pricing: z.looseObject({ prompt: z.string().optional(), completion: z.string().optional() }).optional(),
  benchmarks: z.looseObject({
    artificial_analysis: z.looseObject({ intelligence_index: number }).nullable().optional(),
    design_arena: z.array(z.looseObject({ category: z.string(), arena: z.string().optional(), elo: z.number() })).optional(),
  }).nullable().optional(),
})

const routerList = z.looseObject({ data: z.array(routerRow) })

const benchList = z.looseObject({
  items: z.array(z.looseObject({
    slug: z.string(),
    model: z.string(),
    creator: z.string().nullable().optional(),
    scores: z.looseObject({
      displayCategoryScores: z.looseObject({ reasoning: number, coding: number }).nullable().optional(),
    }).nullable().optional(),
  })),
})

/** One Artificial Analysis catalog row. */
export type AnalysisRow = z.infer<typeof analysisRow>

/** One OpenRouter catalog row, reduced to the fields the profiles read. */
export interface RouterRow {
  readonly id: string
  readonly name: string
  readonly context?: number | undefined
  /** USD per million input tokens. */
  readonly input?: number | undefined
  /** USD per million output tokens. */
  readonly output?: number | undefined
  readonly intelligence?: number | undefined
  /** Design Arena Elo in the code categories. */
  readonly codeElo?: number | undefined
}

/** One BenchLM model with at least one score the profiles read. */
export interface BenchRow {
  readonly slug: string
  readonly name: string
  readonly creator: string
  /** Published 0-100 category score. */
  readonly reasoning?: number | undefined
  /** Published 0-100 category score. */
  readonly coding?: number | undefined
}

/** Schema of cached BenchLM rows. */
export const benchRows = z.array(z.object({
  slug: z.string(), name: z.string(), creator: z.string(),
  reasoning: z.number().optional(), coding: z.number().optional(),
}))

/** Schema of cached Artificial Analysis rows. */
export const analysisRows = z.array(analysisRow)

/** Schema of cached OpenRouter rows. */
export const routerRows = z.array(z.object({
  id: z.string(), name: z.string(),
  context: z.number().optional(), input: z.number().optional(), output: z.number().optional(),
  intelligence: z.number().optional(), codeElo: z.number().optional(),
}))

/** Network settings of one read. */
export interface ReadOptions {
  readonly url: string
  readonly signal: AbortSignal
  readonly fetch: typeof fetch
}

async function readJson(options: ReadOptions, url: string, headers: Record<string, string>): Promise<unknown> {
  const response = await options.fetch(url, { headers, signal: options.signal })
  if (!response.ok) throw new Error(`${new URL(url).host} answered HTTP ${response.status}`)
  return await response.json()
}

/**
 * Read every page of the Artificial Analysis language-model catalog.
 * @param options - endpoint, cancellation, and fetch implementation.
 * @param key - API key, sent only in the `x-api-key` header.
 * @param maxPages - request ceiling that protects the daily quota.
 * @returns the rows of all pages.
 */
export async function readAnalysis(options: ReadOptions, key: string, maxPages: number): Promise<AnalysisRow[]> {
  const rows: AnalysisRow[] = []
  for (let page = 1; page <= maxPages; page += 1) {
    const url = new URL(options.url)
    url.searchParams.set('page', String(page))
    const body = analysisPage.parse(await readJson(options, url.href, { 'x-api-key': key }))
    rows.push(...body.data)
    if (body.pagination?.has_more !== true) return rows
  }
  throw new Error(`Artificial Analysis returned more than ${maxPages} pages; raise maxPages`)
}

/**
 * Read BenchLM's published model file, which needs no key. Its data is licensed
 * CC BY-NC 4.0: non-commercial use with credit to BenchLM.ai.
 * @param options - endpoint, cancellation, and fetch implementation.
 * @returns the models that publish a reasoning or coding score.
 */
export async function readBenchLm(options: ReadOptions): Promise<BenchRow[]> {
  const body = benchList.parse(await readJson(options, options.url, {}))
  return body.items.flatMap((item) => {
    const reasoning = item.scores?.displayCategoryScores?.reasoning ?? undefined
    const coding = item.scores?.displayCategoryScores?.coding ?? undefined
    if (reasoning === undefined && coding === undefined) return []
    return [{
      slug: item.slug,
      name: item.model,
      creator: item.creator ?? '',
      ...reasoning === undefined ? {} : { reasoning },
      ...coding === undefined ? {} : { coding },
    }]
  })
}

const perMillion = (value: string | undefined): number | undefined => {
  const parsed = value === undefined ? Number.NaN : Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed * 1_000_000 : undefined
}

/**
 * Read the public OpenRouter model catalog, which needs no key.
 * @param options - endpoint, cancellation, and fetch implementation.
 * @returns the reduced rows.
 */
export async function readRouter(options: ReadOptions): Promise<RouterRow[]> {
  const body = routerList.parse(await readJson(options, options.url, {}))
  return body.data.map((row) => {
    const input = perMillion(row.pricing?.prompt)
    const output = perMillion(row.pricing?.completion)
    const intelligence = row.benchmarks?.artificial_analysis?.intelligence_index ?? undefined
    const code = row.benchmarks?.design_arena?.find(entry => entry.category === 'codecategories' && (entry.arena ?? 'models') === 'models')
    return {
      id: row.id,
      name: row.name,
      ...row.context_length == null ? {} : { context: row.context_length },
      ...input === undefined ? {} : { input },
      ...output === undefined ? {} : { output },
      ...intelligence === undefined ? {} : { intelligence },
      ...code === undefined ? {} : { codeElo: code.elo },
    }
  })
}
