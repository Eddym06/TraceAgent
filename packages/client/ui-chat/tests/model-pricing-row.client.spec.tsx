// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionListState } from '@eddym06/traceagent-api-session-controller/client'
import type { WorkspaceSnapshot } from '@eddym06/traceagent-api-workspace-controller/client'
import type { SessionPendingInteractionSnapshot } from '@eddym06/traceagent-client-ui-session/client'
import type { GlobalStandardProps } from '@eddym06/traceagent-client-ui-slots'
import { createSnapshotStore } from '@eddym06/traceagent-client-store'
import { bindSnapshotSelector, makeTranslate, stubSettingsScope } from '@eddym06/traceagent-client-test-runtime'
import type { ChatSettings, ModelPrice } from '../src/chat-settings.ts'
import { ModelPricingPolicy } from '../src/client/model-pricing.ts'
import {
  EMPTY_MODEL_PRICING_DRAFT, ModelPricingRow, validateModelPricingDraft,
  type ModelPricingRowProps,
} from '../src/client/settings/ModelPricingRow.tsx'
import { en, es } from '../src/client/locale.ts'

afterEach(cleanup)

function emptySessions() {
  return bindSnapshotSelector(createSnapshotStore<SessionListState>({
    ids: [], byId: {}, current: undefined, phase: 'ready', subagentsByParent: {}, jobsBySession: {}, currentAddress: undefined,
  }))
}

function emptyWorkspaces() {
  return bindSnapshotSelector(createSnapshotStore<WorkspaceSnapshot>({
    items: [], archivedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  }))
}

function noPendingInteraction() {
  return bindSnapshotSelector(createSnapshotStore<SessionPendingInteractionSnapshot>(new Map()))
}

const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']

function mount(initial: Record<string, ModelPrice> = {}, dictionary: typeof en = en) {
  const source = createSnapshotStore<Readonly<Record<string, ModelPrice>>>(initial)
  const setModelPricing = vi.fn((next: Readonly<Record<string, ModelPrice>>) => { source.set(next) })
  const props: ModelPricingRowProps = {
    usePanelInfo: selector => selector({ activePanelId: null }),
    useSessions: emptySessions(),
    useSessionPendingInteraction: noPendingInteraction(),
    useWorkspaces: emptyWorkspaces(),
    useResource,
    useModelPricing: bindSnapshotSelector(source),
    setModelPricing,
    t: makeTranslate(dictionary),
  }
  render(<ModelPricingRow {...props} />)
  return { setModelPricing, source }
}

describe('validateModelPricingDraft', () => {
  it('accepts provider/model keys and optional cache rates', () => {
    expect(validateModelPricingDraft({
      model: ' deepseek/deepseek-chat ',
      inputPerMTok: '0.27',
      outputPerMTok: '1.1',
      cacheReadPerMTok: '',
      cacheWritePerMTok: '0',
    })).toEqual({
      ok: true,
      key: 'deepseek/deepseek-chat',
      price: { inputPerMTok: 0.27, outputPerMTok: 1.1, cacheWritePerMTok: 0 },
    })
    expect(validateModelPricingDraft({
      model: 'openrouter/anthropic/claude-3.5',
      inputPerMTok: '3',
      outputPerMTok: '15',
      cacheReadPerMTok: '0.3',
      cacheWritePerMTok: '3.75',
    })).toEqual({
      ok: true,
      key: 'openrouter/anthropic/claude-3.5',
      price: { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3, cacheWritePerMTok: 3.75 },
    })
  })

  it('rejects malformed model keys, missing required rates, and negative or non-numeric numbers', () => {
    expect(validateModelPricingDraft(EMPTY_MODEL_PRICING_DRAFT)).toEqual({ ok: false, error: 'invalidModel' })
    expect(validateModelPricingDraft({ ...EMPTY_MODEL_PRICING_DRAFT, model: 'deepseek' })).toEqual({ ok: false, error: 'invalidModel' })
    expect(validateModelPricingDraft({ ...EMPTY_MODEL_PRICING_DRAFT, model: '/chat' })).toEqual({ ok: false, error: 'invalidModel' })
    expect(validateModelPricingDraft({ ...EMPTY_MODEL_PRICING_DRAFT, model: 'deepseek/' })).toEqual({ ok: false, error: 'invalidModel' })
    expect(validateModelPricingDraft({ ...EMPTY_MODEL_PRICING_DRAFT, model: 'a / b' })).toEqual({ ok: false, error: 'invalidModel' })
    expect(validateModelPricingDraft({
      ...EMPTY_MODEL_PRICING_DRAFT, model: 'deepseek/chat', inputPerMTok: '-1', outputPerMTok: '1',
    })).toEqual({ ok: false, error: 'invalidInput' })
    expect(validateModelPricingDraft({
      ...EMPTY_MODEL_PRICING_DRAFT, model: 'deepseek/chat', inputPerMTok: '1', outputPerMTok: 'abc',
    })).toEqual({ ok: false, error: 'invalidOutput' })
    expect(validateModelPricingDraft({
      ...EMPTY_MODEL_PRICING_DRAFT, model: 'deepseek/chat', inputPerMTok: '1', outputPerMTok: '2', cacheReadPerMTok: '-0.1',
    })).toEqual({ ok: false, error: 'invalidCacheRead' })
    expect(validateModelPricingDraft({
      ...EMPTY_MODEL_PRICING_DRAFT, model: 'deepseek/chat', inputPerMTok: '1', outputPerMTok: '2', cacheWritePerMTok: 'NaN',
    })).toEqual({ ok: false, error: 'invalidCacheWrite' })
  })
})

describe('ModelPricingPolicy', () => {
  it('publishes updates, persists via Host settings, and ignores identical tables', () => {
    const host = stubSettingsScope<ChatSettings>()
    const policy = new ModelPricingPolicy(host.scope)
    expect(policy.table.getSnapshot()).toEqual({})

    const table = { 'deepseek/chat': { inputPerMTok: 0.27, outputPerMTok: 1.1 } }
    policy.setTable(table)
    expect(policy.table.getSnapshot()).toEqual(table)
    expect(host.set).toHaveBeenCalledWith('modelPricing', table)

    policy.setTable(table)
    expect(host.set).toHaveBeenCalledTimes(1)

    const updated = { 'deepseek/reasoner': { inputPerMTok: 0.55, outputPerMTok: 2.19 } }
    host.publish({ status: 'ready', value: { transcriptView: 'compact', modelPricing: updated }, revision: 1, writable: true })
    expect(policy.table.getSnapshot()).toEqual(updated)
  })
})

describe('ModelPricingRow', () => {
  it('shows the empty hint and validates before adding a model', () => {
    const { setModelPricing } = mount()
    expect(screen.getByText('Model pricing')).toBeDefined()
    expect(screen.getByText('No model prices configured')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Add model' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert').textContent).toBe('Enter a model key as provider/model with no spaces')
    expect(setModelPricing).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Model (provider/model)'), { target: { value: 'deepseek/deepseek-chat' } })
    fireEvent.change(screen.getByLabelText('Input (USD / 1M)'), { target: { value: '0.27' } })
    fireEvent.change(screen.getByLabelText('Output (USD / 1M)'), { target: { value: '1.1' } })
    fireEvent.change(screen.getByLabelText('Cache read (USD / 1M, optional)'), { target: { value: '0.07' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(setModelPricing).toHaveBeenCalledWith({
      'deepseek/deepseek-chat': { inputPerMTok: 0.27, outputPerMTok: 1.1, cacheReadPerMTok: 0.07 },
    })
    expect(screen.getByText('deepseek/deepseek-chat')).toBeDefined()
    expect(screen.getByText('In 0.27 USD · Out 1.1 USD · Cache read 0.07 USD')).toBeDefined()
  })

  it('edits an existing model (including key rename), cancels, and removes entries', () => {
    const { setModelPricing } = mount({
      'deepseek/chat': { inputPerMTok: 0.27, outputPerMTok: 1.1, cacheReadPerMTok: 0.07, cacheWritePerMTok: 0.27 },
      'openai/gpt-4o': { inputPerMTok: 2.5, outputPerMTok: 10 },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Edit pricing for openai/gpt-4o' }))
    fireEvent.change(screen.getByLabelText('Output (USD / 1M)'), { target: { value: '99' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(setModelPricing).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Edit pricing for openai/gpt-4o' }))
    fireEvent.change(screen.getByLabelText('Model (provider/model)'), { target: { value: 'openai/gpt-4.1' } })
    fireEvent.change(screen.getByLabelText('Input (USD / 1M)'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('Output (USD / 1M)'), { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(setModelPricing).toHaveBeenCalledWith({
      'deepseek/chat': { inputPerMTok: 0.27, outputPerMTok: 1.1, cacheReadPerMTok: 0.07, cacheWritePerMTok: 0.27 },
      'openai/gpt-4.1': { inputPerMTok: 2, outputPerMTok: 8 },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Remove pricing for deepseek/chat' }))
    expect(setModelPricing).toHaveBeenLastCalledWith({
      'openai/gpt-4.1': { inputPerMTok: 2, outputPerMTok: 8 },
    })
  })

  it('renders Spanish copy cleanly', () => {
    mount({ 'deepseek/chat': { inputPerMTok: 0.27, outputPerMTok: 1.1 } }, es)
    expect(screen.getByText('Precios por modelo')).toBeDefined()
    expect(screen.getByText('Entrada 0.27 USD · Salida 1.1 USD')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Añadir modelo' }))
    expect(screen.getByLabelText('Modelo (provider/model)')).toBeDefined()
  })
})
