import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ModelBenchmarks } from '../src/index.ts'
import { effortOf, indexNames, linkModel, nameKey } from '../src/match.ts'
import { buildCatalog, profileOf } from '../src/profiles.ts'

const analysis = (name: string, creator: string, intelligence: number, speed: number) => ({
  name, slug: name.toLowerCase().replace(/[^a-z0-9+]+/g, '-'), model_creator: { name: creator, slug: creator },
  evaluations: { artificial_analysis_intelligence_index: intelligence },
  performance_v3: { mean_output_tokens_per_second: speed },
})

const rows = [
  analysis('Qwen3 Max (Low)', 'alibaba', 30, 90),
  analysis('Qwen3 Max (High)', 'alibaba', 50, 40),
  analysis('Command A+', 'cohere', 20, 10),
]

const router = [{ id: 'qwen/qwen3-max', name: 'Qwen: Qwen3 Max', context: 256_000, input: 1, output: 5, codeElo: 1200 }]

const dirs: string[] = []
function cacheFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ta-bench-'))
  dirs.push(dir)
  return join(dir, 'catalog.json')
}

afterEach(() => {
  vi.unstubAllGlobals()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('name linking', () => {
  it('keys one model the same way across spellings and keeps variants apart', () => {
    expect(nameKey('claude-sonnet-4-5')).toBe(nameKey('Claude 4.5 Sonnet'))
    expect(nameKey('qwen2.5-coder-32b-instruct:free')).toBe(nameKey('Qwen2.5 Coder Instruct 32B'))
    expect(nameKey('Command A+')).not.toBe(nameKey('command-a'))
    expect(effortOf('Gemini 4 (Xhigh)')).toBe('xhigh')
    expect(effortOf('GLM (Non-reasoning)')).toBe('none')
    expect(effortOf('Claude (Oct 2024)')).toBe('default')
  })

  it('leaves a name two creators share unlinked unless the request names one', () => {
    const index = indexNames([{ creator: 'alpha', names: ['Nova'] }, { creator: 'beta', names: ['Nova'] }])
    expect(linkModel(index, 'custom', 'nova', 'nova')).toBeUndefined()
    expect(linkModel(index, 'beta', 'nova', 'nova')?.rows).toHaveLength(1)
  })
})

describe('profiles', () => {
  it('gives another provider\'s Qwen model every effort variant and the catalog axes', () => {
    const profile = profileOf(buildCatalog(rows, router), { provider: 'dashscope', model: 'qwen3-max', name: 'qwen3-max' }, {})
    expect(profile?.variants.map(variant => variant.effort).sort()).toEqual(['high', 'low'])
    const high = profile?.variants.find(variant => variant.effort === 'high')
    expect(high?.axes.reasoning).toMatchObject({ raw: 50, score: 1 })
    expect(high?.axes.code?.source).toBe('design-arena')
    expect(high?.axes.context?.raw).toBe(256_000)
  })

  it('reports no profile for a model no source covers and never borrows a sibling', () => {
    const catalog = buildCatalog(rows, router)
    expect(profileOf(catalog, { provider: 'cohere', model: 'command-a', name: 'command-a' }, {})).toBeUndefined()
    expect(profileOf(catalog, { provider: 'x', model: 'mine', name: 'mine' }, { mine: 'Command A+' })?.match).toBe('alias')
  })
})

describe('BenchLM fallback', () => {
  const bench = [
    { slug: 'qwen3-max', name: 'Qwen3 Max', creator: 'Alibaba', reasoning: 58, coding: 66 },
    { slug: 'other', name: 'Other', creator: 'x', reasoning: 90, coding: 90 },
  ]

  it('fills only the axes the other sources leave empty and links models nobody else covers', () => {
    const catalog = buildCatalog(rows, router, bench)
    const high = profileOf(catalog, { provider: 'qwen', model: 'qwen3-max', name: 'Qwen3 Max' }, {})
      ?.variants.find(variant => variant.effort === 'high')
    expect(high?.axes.reasoning?.source).toBe('artificial-analysis')
    expect(high?.axes.code?.source).toBe('design-arena')
    const only = profileOf(buildCatalog([], [], bench), { provider: 'qwen', model: 'qwen3-max', name: 'qwen3-max' }, {})
    expect(only?.variants[0]?.axes).toMatchObject({ reasoning: { raw: 58, score: 0.5, source: 'benchlm' }, code: { raw: 66 } })
  })

  it('reads the published file and keeps only scored models', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => new Response(JSON.stringify(
      new URL(String(input)).host === 'benchlm.ai'
        ? { items: [{ slug: 'qwen3-max', model: 'Qwen3 Max', scores: { displayCategoryScores: { coding: 66 } } }, { slug: 'bare', model: 'Bare' }] }
        : { data: [] }), { status: 200 })))
    const answer = await new ModelBenchmarks(new Context(), { cacheFile: cacheFile() })
      .lookup([{ provider: 'qwen', model: 'qwen3-max', name: 'Qwen3 Max' }], false)
    expect(answer.benchLm).toMatchObject({ state: 'ready', models: 1 })
    expect(answer.profiles[0]?.variants[0]?.axes.code?.source).toBe('benchlm')
  })
})

describe('ModelBenchmarks', () => {
  const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

  it('reads every page once, writes a cache without the key, and answers from it afterwards', async () => {
    const file = cacheFile()
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.host === 'benchlm.ai') return response({ items: [] })
      if (url.host === 'openrouter.ai') {
        return response({ data: [{ id: 'qwen/qwen3-max', name: 'Qwen: Qwen3 Max', context_length: 256_000, pricing: { prompt: '0.000001', completion: '0.000005' } }] })
      }
      const page = Number(url.searchParams.get('page'))
      return response({ data: [rows[page - 1]], pagination: { has_more: page < 2 } })
    })
    vi.stubGlobal('fetch', fetchMock)
    const ctx = new Context()
    ctx.provide('credentials', { resolve: async () => ({ value: 'secret-key' }) } as never)
    const service = new ModelBenchmarks(ctx, { cacheFile: file })
    const ref = [{ provider: 'qwen', model: 'qwen3-max', name: 'Qwen3 Max' }]
    const first = await service.lookup(ref, false)
    expect(first.artificialAnalysis).toMatchObject({ state: 'ready', models: 2 })
    expect(first.profiles[0]?.variants).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    await service.lookup(ref, false)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(readFileSync(file, 'utf8')).not.toContain('secret-key')
  })

  it('serves OpenRouter data and says the key is missing without one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({ data: [], items: [] })))
    const service = new ModelBenchmarks(new Context(), { cacheFile: cacheFile() })
    const answer = await service.lookup([], false)
    expect(answer.keyConfigured).toBe(false)
    expect(answer.artificialAnalysis.state).toBe('missing-key')
    expect(answer.openRouter.state).toBe('ready')
  })
})
