// @vitest-environment jsdom
/**
 * The per-turn limits dialog the mode menu opens: the row summary, the
 * argument validation, and the apply and clear paths.
 */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatLimits, limitsArgs, TurnLimitsModal, type TurnLimits } from '../src/client/TurnLimitsModal.tsx'
import { en } from '../src/client/locales.ts'

afterEach(() => { cleanup() })

const t = (key: keyof typeof en, vars?: Record<string, string | number>): string =>
  Object.entries(vars ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), en[key])

describe('formatLimits', () => {
  it('summarizes each active limit, and reads off without any', () => {
    expect(formatLimits(undefined, t)).toBe(en.limitsNone)
    expect(formatLimits({ warnAt: 0.8 }, t)).toBe(en.limitsNone)
    expect(formatLimits({ minutes: 30, steps: 100, usd: 2.5, warnAt: 0.8 }, t)).toBe('30m · 100 steps · $2.50')
  })
})

describe('limitsArgs', () => {
  const drafts = { minutes: '', steps: '', usd: '', warn: '80' }

  it('builds the command arguments from the filled fields', () => {
    expect(limitsArgs({ minutes: ' 30 ', steps: '100', usd: '2.5', warn: '79.6' })).toEqual({
      ok: true, args: 'minutes=30 steps=100 usd=2.5 warn=80',
    })
    expect(limitsArgs({ ...drafts, steps: '3', warn: '' })).toEqual({ ok: true, args: 'steps=3' })
  })

  it.each([
    [{ ...drafts, minutes: '0' }, 'limitsErrorMinutes'],
    [{ ...drafts, minutes: 'abc' }, 'limitsErrorMinutes'],
    [{ ...drafts, steps: '1.5' }, 'limitsErrorSteps'],
    [{ ...drafts, steps: '0' }, 'limitsErrorSteps'],
    [{ ...drafts, usd: '-1' }, 'limitsErrorUsd'],
    [{ ...drafts, usd: 'x' }, 'limitsErrorUsd'],
    [drafts, 'limitsErrorEmpty'],
    [{ ...drafts, steps: '4', warn: '40' }, 'limitsErrorWarnAt'],
    [{ ...drafts, steps: '4', warn: '99' }, 'limitsErrorWarnAt'],
    [{ ...drafts, steps: '4', warn: 'x' }, 'limitsErrorWarnAt'],
  ])('refuses %o with %s', (input, error) => {
    expect(limitsArgs(input)).toEqual({ ok: false, error })
  })
})

describe('TurnLimitsModal', () => {
  function mount(limits: TurnLimits | undefined, open = true) {
    const onClose = vi.fn()
    const onSubmit = vi.fn()
    const view = render(<TurnLimitsModal open={open} limits={limits} t={t} onClose={onClose} onSubmit={onSubmit} />)
    return { ...view, onClose, onSubmit }
  }

  it('renders nothing while closed', () => {
    mount(undefined, false)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('starts from the active limits and offers to clear them', () => {
    const view = mount({ minutes: 10, steps: 20, usd: 1.5, warnAt: 0.9 })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: en.limitsMinutes }).value).toBe('10')
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: en.limitsSteps }).value).toBe('20')
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: en.limitsUsd }).value).toBe('1.5')
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: en.limitsWarnAt }).value).toBe('90')
    fireEvent.click(within(dialog).getByRole('button', { name: en.limitsClear }))
    expect(view.onClose).toHaveBeenCalled()
    expect(view.onSubmit).toHaveBeenCalledWith('/limits clear')
  })

  it('shows the first problem instead of submitting, then submits once fixed', () => {
    const view = mount(undefined)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: en.limitsClear })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: en.limitsApply }))
    expect(within(dialog).getByRole('alert').textContent).toBe(en.limitsErrorEmpty)
    expect(view.onSubmit).not.toHaveBeenCalled()
    fireEvent.change(within(dialog).getByRole('textbox', { name: en.limitsUsd }), { target: { value: '3' } })
    fireEvent.click(within(dialog).getByRole('button', { name: en.limitsApply }))
    expect(view.onSubmit).toHaveBeenCalledWith('/limits usd=3 warn=80')
  })

  it('closes from Cancel', () => {
    const view = mount(undefined)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.limitsCancel }))
    expect(view.onClose).toHaveBeenCalled()
    expect(view.onSubmit).not.toHaveBeenCalled()
  })
})
