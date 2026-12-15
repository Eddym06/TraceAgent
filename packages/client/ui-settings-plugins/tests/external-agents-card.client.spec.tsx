// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { ExternalAgentsCard, type ExternalAgentsCardProps } from '../src/client/ExternalAgentsCard.tsx'
import type { ExternalAgentsCardState } from '../src/client/external-agents-card-controller.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const field = (text: string) => ({ text, overridden: false, invalid: false })

const status = (id: 'goose' | 'codex', installed: boolean) => ({
  id, label: id, installed, path: '', signedIn: 'unknown' as const, installCommand: `install ${id}`,
  loginCommand: `login ${id}`, supportsModel: id === 'codex', toolName: `subagent_${id}`, active: false, error: '',
})

function card(edit = vi.fn()) {
  const state: ExternalAgentsCardState = {
    available: true, writable: true, dirty: false, invalid: false, saving: false, failed: false,
    checking: false, checkFailed: false,
    agents: [
      { status: status('goose', false), enabled: field('false'), access: field('restricted'), model: field(''), note: field('') },
      { status: status('codex', true), enabled: field('true'), access: field('restricted'), model: field(''), note: field('') },
    ],
  }
  const props = {
    t: makeTranslate(en), useExternalAgentsCard: (select: (value: ExternalAgentsCardState) => unknown) => select(state),
    edit, resetField: vi.fn(), save: vi.fn(), discard: vi.fn(), refresh: vi.fn(),
  } as unknown as ExternalAgentsCardProps
  render(<ExternalAgentsCard {...props} />)
  fireEvent.click(screen.getByRole('button', { name: /External agents/ }))
  return { edit }
}

describe('ExternalAgentsCard', () => {
  it('shows how to install a missing agent and does not let it be enabled', () => {
    card()

    expect(screen.getByText('install goose')).toBeTruthy()
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /goose/ }).disabled).toBe(true)
    expect(screen.queryByText('install codex')).toBeNull()
  })

  it('offers the options of an enabled agent and stages a change', () => {
    const { edit } = card()

    expect(screen.getByLabelText('Model')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('When to use it'), { target: { value: 'reviews' } })
    expect(edit).toHaveBeenCalledWith('codex_note', 'reviews')
    fireEvent.click(screen.getByRole('checkbox', { name: /codex/ }))
    expect(edit).toHaveBeenCalledWith('codex_enabled', 'false')
  })
})
