// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/index.ts'
import { formatTokens, type ContextProps } from '../src/client/ContextBody.tsx'
import { ContextSection } from '../src/client/ContextSection.tsx'
import { contextOccupancy } from '../src/client/context-occupancy.ts'
import css from '../src/client/ContextBody.module.css'
import { en, es } from '../src/client/locales.ts'

afterEach(cleanup)

const tEn = makeTranslate(en, commonEn) as ContextProps['t']
const tEs = makeTranslate(es, commonEn) as ContextProps['t']

const BREAKDOWN = { systemTokens: 120, toolsTokens: 21_500, messageTokens: 477_000 }
const ROW = {
  id: 'mcp-docs', serverName: 'docs', transport: 'stdio', command: 'npx', args: [], url: '', envKeys: [], secretNames: [], problem: '',
  description: 'Reads the docs', toolCount: 3, toolTokens: 14_800,
}

const segmentClass = css.segment
if (segmentClass === undefined) throw new Error('segment class missing from ContextBody.module.css')

type Rows = Awaited<ReturnType<ContextProps['list']>>['rows']
type Skills = Awaited<ReturnType<ContextProps['listSkills']>>['skills']

const SKILL = {
  name: 'pdf-tools', description: 'Fills PDF forms', source: 'user-ta', path: '/s/pdf-tools/SKILL.md', managed: true,
  modelInvocable: true, catalogTokens: 1_200,
}

async function section(
  values: Record<string, unknown>,
  rows: Rows | Error = [],
  t: ContextProps['t'] = tEn,
  opened = true,
  skills: Skills | Error = [],
) {
  const props = {
    useProjection: (key: string) => values[key],
    t,
    sessionId: 's-1',
    dismiss: () => {},
    list: () => rows instanceof Error ? Promise.reject(rows) : Promise.resolve({ path: '/p', rows }),
    listSkills: () => skills instanceof Error ? Promise.reject(skills) : Promise.resolve({ root: '/s', skills }),
  } as unknown as ContextProps
  const view = render(<ContextSection {...props} />)
  if (opened) {
    fireEvent.click(view.getByRole('menuitem'))
    await act(async () => { await Promise.resolve() })
  }
  return view
}

describe('ContextSection', () => {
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

  it('is a row that opens downward and closes again, showing the percent on the row', async () => {
    const view = await section({ contextPressure: { pressureTokens: 32_000, contextWindow: 128_000 } }, [], tEn, false)
    const row = view.getByRole('menuitem')
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(row.textContent).toContain('Context')
    expect(row.textContent).toContain('25%')
    expect(view.container.querySelector('[data-context-panel]')).toBeNull()
    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(view.container.querySelector('[data-context-panel]')).not.toBeNull()
    fireEvent.click(row)
    expect(view.container.querySelector('[data-context-panel]')).toBeNull()
  })

  it('shows no percent on the row and says usage is not available until pressure and capacity are known', async () => {
    for (const values of [{}, { contextPressure: { pressureTokens: 32_000 } }, { contextPressure: { contextWindow: 128_000 } }]) {
      const view = await section(values)
      expect(view.getByRole('menuitem').textContent).not.toContain('%')
      expect(view.container.textContent).toContain('Usage appears after the first response.')
      expect(view.container.querySelector('svg[role="img"]')).toBeNull()
      cleanup()
    }
  })

  it('shows the ring, the figures and one bar segment per composition row', async () => {
    const view = await section({ contextPressure: { pressureTokens: 32_000, contextWindow: 128_000 }, contextBreakdown: BREAKDOWN })
    expect(view.getByRole('img', { name: '25% of context used' })).toBeTruthy()
    const text = view.container.textContent ?? ''
    expect(text).toContain('of context used')
    expect(text).toContain('~32K / 128K')
    expect(text).toContain('System prompt~120')
    expect(text).toContain('Tool definitions~21.5K')
    expect(text).toContain('Messages~477K')
    expect(view.container.getElementsByClassName(segmentClass)).toHaveLength(3)
  })

  it('lets each locale own its words', async () => {
    const values = { contextPressure: { pressureTokens: 32_000, contextWindow: 128_000 }, contextBreakdown: BREAKDOWN }
    const view = await section(values, [], tEs)
    expect(view.getByRole('img', { name: '25% del contexto utilizado' })).toBeTruthy()
    expect(view.getByRole('menuitem').textContent).toContain('Contexto')
    expect(view.container.textContent).toContain('Prompt del sistema')
    expect(view.container.textContent).toContain('Herramientas MCP')
  })

  it('draws no bar segment at zero occupancy', async () => {
    const view = await section({ contextPressure: { pressureTokens: 0, contextWindow: 128_000 }, contextBreakdown: BREAKDOWN })
    expect(view.container.getElementsByClassName(segmentClass)).toHaveLength(0)
    expect(view.container.textContent).toContain('~0 / 128K')
  })

  it('reads the ring from the projected figure so a compaction shows at once', async () => {
    const view = await section({
      contextPressure: { pressureTokens: 32_000, projectedTokens: 3_000, contextWindow: 128_000 },
      contextBreakdown: BREAKDOWN,
    })
    expect(view.getByRole('img', { name: '2% of context used' })).toBeTruthy()
    expect(view.container.textContent).toContain('~3K / 128K')
  })

  it('omits the composition rows and falls back to one plain segment without contextBreakdown', async () => {
    const view = await section({ contextPressure: { pressureTokens: 32_000, contextWindow: 128_000 } })
    expect(view.container.textContent).not.toContain('System prompt')
    expect(view.container.getElementsByClassName(segmentClass)).toHaveLength(1)
  })

  it('counts the tokens the MCP servers cost, in total and per server, and marks a server that is not connected', async () => {
    const view = await section({}, [
      ROW,
      { ...ROW, id: 'mcp-small', serverName: 'small', toolTokens: 600 },
      { ...ROW, id: 'mcp-off', serverName: 'off', toolCount: 0, toolTokens: 0 },
    ])
    const text = view.container.querySelector('[data-context-panel]')?.textContent ?? ''
    expect(text).toContain('MCP Tools')
    expect(text).toContain('~15.4K tokens')
    expect(text).toContain('docs~14.8K')
    expect(text).toContain('small~600')
    expect(text).toContain('offNot connected')
    expect(text).not.toContain('tools')
  })

  it('says so when no MCP tools are in use or the list cannot be read', async () => {
    expect((await section({}, [])).container.textContent).toContain('No MCP tools in use.')
    cleanup()
    expect((await section({}, [{ ...ROW, toolTokens: 0, toolCount: 0 }])).container.textContent).toContain('No MCP tools in use.')
    cleanup()
    expect((await section({}, new Error('boom'))).container.textContent).toContain('The MCP servers could not be read.')
  })

  it('reads the MCP rows only once the row is opened', async () => {
    let reads = 0
    const props = {
      useProjection: () => undefined, t: tEn, sessionId: 's-1', dismiss: () => {},
      list: () => { reads += 1; return Promise.resolve({ path: '/p', rows: [] }) },
      listSkills: () => { reads += 1; return Promise.resolve({ root: '/s', skills: [] }) },
    } as unknown as ContextProps
    const view = render(<ContextSection {...props} />)
    expect(reads).toBe(0)
    fireEvent.click(view.getByRole('menuitem'))
    await act(async () => { await Promise.resolve() })
    expect(reads).toBe(2)
  })

  it('names a server by its own name when it carries no description', async () => {
    const view = await section({}, [{ ...ROW, description: '', serverName: 'plain' }])
    expect(view.container.querySelector('[title="plain"]')).not.toBeNull()
    expect(view.container.querySelector('[title="Reads the docs"]')).toBeNull()
  })

  it('ignores a server list that fails after the row is closed', async () => {
    let fail: (error: Error) => void = () => {}
    const pending = new Promise<never>((_resolve, reject) => { fail = reject })
    const props = {
      useProjection: () => undefined, t: tEn, sessionId: 's-1', dismiss: () => {},
      list: () => pending,
      listSkills: () => pending,
    } as unknown as ContextProps
    const view = render(<ContextSection {...props} />)
    fireEvent.click(view.getByRole('menuitem'))
    view.unmount()
    await act(async () => { fail(new Error('late failure')) })
  })

  it('counts the tokens the skill catalog costs, in total and per skill, and marks a skill only the user can start', async () => {
    const view = await section({}, [], tEn, true, [
      SKILL,
      { ...SKILL, name: 'notes', description: '', catalogTokens: 40 },
      { ...SKILL, name: 'deploy', modelInvocable: false, catalogTokens: 0 },
    ])
    const text = view.container.querySelector('[data-context-panel]')?.textContent ?? ''
    expect(text).toContain('Skills~1.2K tokens')
    expect(text).toContain('pdf-tools~1.2K')
    expect(text).toContain('notes~40')
    expect(text).toContain('deployOnly you can start it')
    expect(view.container.querySelector('[title="notes"]')).not.toBeNull()
    expect(view.container.querySelector('[title="Fills PDF forms"]')).not.toBeNull()
  })

  it('says so when no skill reaches the model or the skills cannot be read', async () => {
    expect((await section({}, [], tEn, true, [])).container.textContent).toContain('No skills the model can load.')
    cleanup()
    expect((await section({}, [], tEs, true, new Error('boom'))).container.textContent).toContain('No se pudieron leer las skills.')
  })
})
