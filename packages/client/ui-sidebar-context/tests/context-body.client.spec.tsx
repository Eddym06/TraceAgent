// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/index.ts'
import { createContextBody, formatTokens, type ContextBodyProps } from '../src/client/ContextBody.tsx'
import { contextOccupancy } from '../src/client/context-occupancy.ts'
import css from '../src/client/ContextBody.module.css'
import { en, es } from '../src/client/locales.ts'

afterEach(cleanup)

const tEn = makeTranslate(en, commonEn) as ContextBodyProps['t']
const tEs = makeTranslate(es, commonEn) as ContextBodyProps['t']

const BREAKDOWN = { systemTokens: 120, toolsTokens: 21_500, messageTokens: 477_000 }
const ROW = {
  id: 'mcp-docs', serverName: 'docs', transport: 'stdio', command: 'npx', args: [], url: '', envKeys: [],
  description: 'Reads the docs', toolCount: 3,
}

const segmentClass = css.segment
if (segmentClass === undefined) throw new Error('segment class missing from ContextBody.module.css')

type Snapshot = Awaited<ReturnType<Parameters<typeof createContextBody>[0]['list']>>

async function body(
  values: Record<string, unknown>,
  rows: Snapshot['rows'] | Error = [],
  t: ContextBodyProps['t'] = tEn,
) {
  const Body = createContextBody({
    list: () => rows instanceof Error ? Promise.reject(rows) : Promise.resolve({ path: '/p', rows }),
  })
  const props = { useProjection: (key: string) => values[key], t, sessionId: 's-1' } as unknown as ContextBodyProps
  const view = render(<Body {...props} />)
  await act(async () => { await Promise.resolve() })
  return view
}

describe('ContextBody', () => {
  it('computes occupancy only when both a numerator and capacity are known', () => {
    expect(contextOccupancy({ pressureTokens: 32_000, projectedTokens: 6_000, contextWindow: 128_000 }))
      .toEqual({ percent: 5, usedTokens: 6_000, contextWindow: 128_000 })
    expect(contextOccupancy({ pressureTokens: 32_000, contextWindow: 128_000 }))
      .toEqual({ percent: 25, usedTokens: 32_000, contextWindow: 128_000 })
    expect(contextOccupancy({ pressureTokens: 32_000 })).toBeNull()
    expect(contextOccupancy({ contextWindow: 128_000 })).toBeNull()
    expect(contextOccupancy(undefined)).toBeNull()
    expect(contextOccupancy({ pressureTokens: 300_000, contextWindow: 128_000 })?.percent).toBe(100)
  })

  it('formats token counts compactly', () => {
    expect(formatTokens(120)).toBe('120')
    expect(formatTokens(21_500)).toBe('21.5K')
    expect(formatTokens(128_000)).toBe('128K')
    expect(formatTokens(1_250_000)).toBe('1.3M')
  })

  it('says usage is not available until both pressure and capacity are known', async () => {
    for (const values of [{}, { contextPressure: { pressureTokens: 32_000 } }, { contextPressure: { contextWindow: 128_000 } }]) {
      const view = await body(values)
      expect(view.container.textContent).toContain('Usage appears after the first response.')
      expect(view.container.querySelector('svg')).toBeNull()
      cleanup()
    }
  })

  it('shows the ring, the figures and one bar segment per composition row', async () => {
    const view = await body({ contextPressure: { pressureTokens: 32_000, contextWindow: 128_000 }, contextBreakdown: BREAKDOWN })
    expect(view.getByRole('img', { name: '25% of context used' })).toBeTruthy()
    const text = view.container.textContent ?? ''
    expect(text).toContain('25%')
    expect(text).toContain('of context used')
    expect(text).toContain('~32K / 128K')
    expect(text).toContain('System prompt~120')
    expect(text).toContain('Tool definitions~21.5K')
    expect(text).toContain('Messages~477K')
    expect(view.container.getElementsByClassName(segmentClass)).toHaveLength(3)
  })

  it('lets each locale own its words', async () => {
    const view = await body({ contextPressure: { pressureTokens: 32_000, contextWindow: 128_000 }, contextBreakdown: BREAKDOWN }, [], tEs)
    expect(view.getByRole('img', { name: '25% del contexto utilizado' })).toBeTruthy()
    expect(view.container.textContent).toContain('Prompt del sistema')
    expect(view.container.textContent).toContain('Herramientas MCP')
  })

  it('draws no bar segment at zero occupancy', async () => {
    const view = await body({ contextPressure: { pressureTokens: 0, contextWindow: 128_000 }, contextBreakdown: BREAKDOWN })
    expect(view.container.getElementsByClassName(segmentClass)).toHaveLength(0)
    expect(view.container.textContent).toContain('~0 / 128K')
  })

  it('reads the ring from the projected figure so a compaction shows at once', async () => {
    const view = await body({
      contextPressure: { pressureTokens: 32_000, projectedTokens: 3_000, contextWindow: 128_000 },
      contextBreakdown: BREAKDOWN,
    })
    expect(view.getByRole('img', { name: '2% of context used' })).toBeTruthy()
    expect(view.container.textContent).toContain('~3K / 128K')
  })

  it('omits the composition rows and falls back to one plain segment without contextBreakdown', async () => {
    const view = await body({ contextPressure: { pressureTokens: 32_000, contextWindow: 128_000 } })
    expect(view.container.textContent).not.toContain('System prompt')
    expect(view.container.getElementsByClassName(segmentClass)).toHaveLength(1)
  })

  it('lists the MCP servers with their tool counts, and says when one is not connected', async () => {
    const view = await body({}, [ROW, { ...ROW, id: 'mcp-one', serverName: 'one', toolCount: 1 }, { ...ROW, id: 'mcp-off', serverName: 'off', toolCount: 0 }])
    const text = view.container.querySelector('[data-context-mcp]')?.textContent ?? ''
    expect(text).toContain('MCP Tools')
    expect(text).toContain('docs3 tools')
    expect(text).toContain('one1 tool')
    expect(text).toContain('offNot connected')
  })

  it('says so when no MCP server is configured or the list cannot be read', async () => {
    expect((await body({})).container.textContent).toContain('No MCP servers are configured.')
    cleanup()
    expect((await body({}, new Error('boom'))).container.textContent).toContain('The MCP servers could not be read.')
  })
})
