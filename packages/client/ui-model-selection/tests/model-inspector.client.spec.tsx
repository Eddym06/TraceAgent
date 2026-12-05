// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BenchmarkSnapshot, ModelSelection } from '@eddym06/traceagent-api-remotes/client'
import { createSnapshotStore } from '@eddym06/traceagent-client-store'
import type { ComponentProps } from 'react'
import { BenchmarkDirectory } from '../src/client/benchmarks.ts'
import type { ModelDirectoryState } from '../src/client/directory.ts'
import { variantFor } from '../src/client/ModelInspector.tsx'
import { ModelSelect } from '../src/client/ModelSelect.tsx'
import { en } from '../src/client/locales.ts'

const t: ComponentProps<typeof ModelSelect>['t'] = (key, params) => {
  const template = (en as Record<string, string>)[key] ?? key
  return params === undefined
    ? template
    : template.replace(/\{(\w+)\}/g, (match, name: string) => name in params ? String(params[name]) : match)
}

const axis = (score: number, raw: number) => ({ score, raw, source: 'artificial-analysis' as const })

const snapshot: BenchmarkSnapshot = {
  profiles: [{
    provider: 'qwen', model: 'qwen3-max', match: 'name',
    variants: [
      { effort: 'low', label: 'Qwen3 Max (Low)', axes: { reasoning: axis(0.4, 30) } },
      { effort: 'high', label: 'Qwen3 Max (High)', axes: { reasoning: axis(0.9, 50) } },
    ],
  }],
  artificialAnalysis: { state: 'ready', models: 2 },
  openRouter: { state: 'ready', models: 1 },
  benchLm: { state: 'ready', models: 1 },
  credentialRef: 'ARTIFICIAL_ANALYSIS_API_KEY',
  keyConfigured: true,
  refreshing: false,
}

const state: ModelDirectoryState = {
  current: { provider: 'other', model: 'plain' },
  routable: true,
  groups: [
    { id: 'other', name: 'Other', models: [{ id: 'plain', name: 'Plain' }] },
    {
      id: 'qwen', name: 'Qwen',
      models: [{ id: 'qwen3-max', name: 'Qwen3 Max', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'high' } }],
    },
  ],
  failures: [],
  status: 'ready',
  error: null,
}

function mount(select = vi.fn(async (_selection: ModelSelection) => true)) {
  const lookup = vi.fn(async () => ({ ok: true as const, value: snapshot }))
  render(<ModelSelect
    locked={false}
    available
    directory={createSnapshotStore<ModelDirectoryState>(state)}
    load={vi.fn()}
    select={select}
    benchmarks={new BenchmarkDirectory({ lookup })}
    t={t}
  />)
  fireEvent.click(screen.getByRole('button', { name: /Select model/ }))
  return { select, lookup }
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: !query.includes('reduce') || query.includes('reduced-motion'),
    addEventListener: () => {}, removeEventListener: () => {},
  }))
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  Element.prototype.scrollIntoView = () => {}
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('desktop model inspector', () => {
  it('shows the figures of the highlighted model and selects it with the previewed level', async () => {
    const { select, lookup } = mount()
    expect(lookup).toHaveBeenCalledWith(expect.arrayContaining([{ provider: 'qwen', model: 'qwen3-max', name: 'Qwen3 Max' }]), false)
    expect(await screen.findByText('No benchmark source covers this model.')).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    await waitFor(() => { expect(screen.getAllByText('Index 50').length).toBeGreaterThan(0) })
    fireEvent.click(screen.getByRole('button', { name: 'Low' }))
    expect(screen.getAllByText('Index 30').length).toBeGreaterThan(0)
    expect(select).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Use this model' }))
    await waitFor(() => { expect(select).toHaveBeenCalledWith({ provider: 'qwen', model: 'qwen3-max', reasoningEffort: 'low' }) })
  })

  it('filters by name and closes on Escape', () => {
    mount()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'qwen' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('falls back to the strongest measured level when the selected one is unmeasured', () => {
    const profile = snapshot.profiles[0]!
    expect(variantFor(profile, 'low')?.effort).toBe('low')
    expect(variantFor(profile, 'max')?.effort).toBe('high')
  })
})
