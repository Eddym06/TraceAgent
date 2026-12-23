// @vitest-environment jsdom
/** The form: what it shows, what it refuses, and that the typed values go nowhere but into the answer. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import type { EnvyClockAnswer, EnvyClockRequestItem } from '@eddym06/traceagent-envyclock/types'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { PendingForm } from '../src/client/contract.ts'
import type { EnvyClockFormProps, FormRequest } from '../src/client/contract.ts'
import { EnvyClockForm } from '../src/client/EnvyClockForm.tsx'
import { en, es } from '../src/client/locales.ts'

afterEach(cleanup)

const t = ((key: keyof typeof en, params: Record<string, string> = {}) =>
  Object.entries(params).reduce((text, [name, value]) => text.replace(`{${name}}`, value), en[key])) as unknown as EnvyClockFormProps['t']

function item(overrides: Partial<EnvyClockRequestItem> = {}): EnvyClockRequestItem {
  return {
    name: 'API_KEY', label: 'API key', purpose: 'Opens the service.', scope: 'workspace', hosts: [], newHosts: [],
    optional: false, stored: false, commands: 'ask', ...overrides,
  }
}

function show(items: EnvyClockRequestItem[], overrides: Partial<FormRequest> = {}): { pending: PendingForm; answers: EnvyClockAnswer[] } {
  const pending = new PendingForm('s1' as SessionId, { reason: 'To test the service.', items, protection: 'key-file', minLength: 6, ...overrides })
  const answers: EnvyClockAnswer[] = []
  void pending.result.then(answer => answers.push(answer))
  render(<EnvyClockForm {...({ matched: pending, t } as unknown as EnvyClockFormProps)} />)
  return { pending, answers }
}

const field = (label = 'API key'): HTMLInputElement => screen.getByLabelText(label)
const type = (value: string, label?: string): void => { fireEvent.change(field(label), { target: { value } }) }
const press = (name: string): void => { fireEvent.click(screen.getByRole('button', { name })) }

function paste(value: string): { prevented: boolean } {
  const event = createEvent.paste(field(), { clipboardData: { getData: () => value } })
  fireEvent(field(), event)
  return { prevented: event.defaultPrevented }
}

describe('EnvyClockForm', () => {
  it('has the same copy keys and placeholders in both languages', () => {
    const holes = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort()
    for (const key of Object.keys(en) as (keyof typeof en)[]) expect(holes(es[key])).toEqual(holes(en[key]))
  })

  it('says what is asked, why, and where each value may go', () => {
    show([
      item({ hosts: ['api.example.com'], newHosts: ['api.example.com'], scope: 'global' }),
      item({ name: 'PASSWORD', label: 'Password', optional: true }),
      item({ name: 'OLD', label: 'Old', stored: true, hosts: ['old.example.com', 'new.example.com'], newHosts: ['new.example.com'] }),
    ])
    expect(screen.getByRole('heading').textContent).toBe('TraceAgent needs 3 values from you')
    expect(screen.getByText('To test the service.')).toBeTruthy()
    expect(screen.getByText('api.example.com')).toBeTruthy()
    expect(screen.getByText(en.scopeGlobal)).toBeTruthy()
    expect(screen.getByText(en.noHosts)).toBeTruthy()
    expect(screen.getByText(en.optional)).toBeTruthy()
    expect(screen.getByText(en.stored)).toBeTruthy()
    // Only a host added to a stored value is news; every host of a first request is.
    expect(screen.getAllByText(en.hostNew)).toHaveLength(1)
    expect(field('Old').placeholder).toBe(en.placeholderStored)
    expect(screen.getByText(en.protectionFile)).toBeTruthy()
  })

  it('hides what is typed, shows it on request, and keeps it from the browser\'s helpers', () => {
    show([item()], { protection: 'windows-account' })
    expect(screen.getByRole('heading').textContent).toBe(en.titleOne)
    expect(screen.getByText(en.protectionWindows)).toBeTruthy()
    expect(document.activeElement).toBe(field())
    expect(field().type).toBe('password')
    expect(field().getAttribute('spellcheck')).toBe('false')
    expect(field().autocomplete).toBe('off')
    expect(screen.queryByRole('button', { name: en.show })).toBeNull()
    type('fake-value')
    press(en.show)
    expect(field().type).toBe('text')
    press(en.hide)
    expect(field().type).toBe('password')
  })

  it('answers with the typed values and the choice about commands', async () => {
    const { answers } = show([item(), item({ name: 'EXTRA', label: 'Extra', optional: true })])
    type('fake-value')
    fireEvent.click(screen.getByRole('switch', { name: en.commands }))
    press(en.save)
    await Promise.resolve()
    expect(answers).toEqual([{
      kind: 'submitted', commands: 'allow', values: [{ name: 'API_KEY', value: 'fake-value' }, { name: 'EXTRA', value: '' }],
    }])
  })

  it('starts from the choice already made for stored values, and lets the user take it back', async () => {
    const { answers } = show([item({ stored: true, commands: 'allow' })])
    const toggle = screen.getByRole('switch', { name: en.commands })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    press(en.save)
    await Promise.resolve()
    expect(answers).toEqual([{ kind: 'submitted', commands: 'ask', values: [{ name: 'API_KEY', value: '' }] }])
  })

  it('names what is missing or too short after a try, and not before', async () => {
    const { answers } = show([item(), item({ name: 'PIN', label: 'Pin', optional: true })])
    type('1234', 'Pin')
    expect(screen.queryByText(en.missing)).toBeNull()
    press(en.save)
    expect(screen.getByText(en.missing)).toBeTruthy()
    expect(screen.getByText('It needs at least 6 characters; a shorter one could not be hidden.')).toBeTruthy()
    expect(field().getAttribute('aria-invalid')).toBe('true')
    await Promise.resolve()
    expect(answers).toEqual([])
    type('fake-value')
    type('', 'Pin')
    expect(screen.queryByText(en.missing)).toBeNull()
    press(en.save)
    await Promise.resolve()
    expect(answers).toHaveLength(1)
  })

  it('keeps the lines of a pasted key, and can take it back', async () => {
    const { answers } = show([item()])
    expect(paste('fake-one-line\n').prevented).toBe(false)
    expect(paste('-----BEGIN-----\nfake\n-----END-----\n').prevented).toBe(true)
    expect(screen.getByText('Pasted value with 3 lines')).toBeTruthy()
    press(en.clear)
    expect(field().value).toBe('')
    paste('-----BEGIN-----\nfake\n-----END-----\r\n')
    press(en.save)
    await Promise.resolve()
    expect(answers).toMatchObject([{ values: [{ value: '-----BEGIN-----\nfake\n-----END-----' }] }])
  })

  it('collapses without losing what was typed', () => {
    show([item()])
    type('fake-value')
    press(en.minimize)
    expect(screen.queryByLabelText('API key')).toBeNull()
    press(en.maximize)
    expect(field().value).toBe('fake-value')
  })

  it('declines', async () => {
    const { answers } = show([item()])
    press(en.decline)
    await Promise.resolve()
    expect(answers).toEqual([{ kind: 'declined' }])
  })

  describe('with browser storage', () => {
    beforeEach(() => { localStorage.clear(); sessionStorage.clear() })

    it('leaves no typed value in it, in the request, or in the next form', () => {
      const { pending } = show([item()])
      type('fake-value')
      expect(JSON.stringify([Object.values(localStorage), Object.values(sessionStorage), pending])).not.toContain('fake-value')
      cleanup()
      show([item()])
      expect(field().value).toBe('')
    })
  })
})
