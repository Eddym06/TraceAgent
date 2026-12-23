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
  mount(pending)
  return { pending, answers }
}

function mount(pending: PendingForm | undefined): void {
  const useOpenForm = (select: (form: PendingForm | undefined) => unknown): unknown => select(pending)
  render(<EnvyClockForm {...({ useOpenForm, t } as unknown as EnvyClockFormProps)} />)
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

  it('shows nothing without a request', () => {
    mount(undefined)
    expect(document.querySelector('form')).toBeNull()
  })

  it('keeps to the names, the fields, and what saving newly allows', () => {
    show([
      item({ hosts: ['api.example.com'], newHosts: ['api.example.com'], scope: 'global' }),
      item({ name: 'PASSWORD', label: 'Password', optional: true }),
      item({
        name: 'OLD', label: 'Old', stored: true, scope: 'global', hosts: ['old.example.com', 'new.example.com'], newHosts: ['new.example.com'],
      }),
    ])
    expect(screen.getByRole('heading').textContent).toBe('EnvyClock: 3 values the agent needs')
    expect(screen.getByText('To test the service.')).toBeTruthy()
    expect(screen.getByText(`It can be sent to api.example.com · ${en.scopeGlobal}`)).toBeTruthy()
    // Only a host added to a stored value is news; what it could already do is behind Details.
    expect(screen.getByText('New: it can also be sent to new.example.com')).toBeTruthy()
    expect(screen.getByText(en.optional)).toBeTruthy()
    expect(screen.getByText(en.stored)).toBeTruthy()
    expect(field('Old').placeholder).toBe(en.placeholderStored)
    expect(screen.queryByText(en.protectionFile)).toBeNull()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('has the purpose, the whole reach, and the protection behind Details', () => {
    show([
      item({ hosts: ['api.example.com'], newHosts: [], stored: true }),
      item({ name: 'PASSWORD', label: 'Password', scope: 'global' }),
    ])
    press(en.details)
    expect(screen.getByText(/^Opens the service\. Only in this project\. It can be sent to api\.example\.com\.$/)).toBeTruthy()
    expect(screen.getByText(`Opens the service. ${en.scopeGlobal}. ${en.noHosts}`)).toBeTruthy()
    expect(screen.getByText(en.protectionFile)).toBeTruthy()
    press(en.detailsHide)
    expect(screen.queryByText(en.protectionFile)).toBeNull()
  })

  it('hides what is typed, shows it on request, and keeps it from the browser\'s helpers', () => {
    show([item()], { protection: 'windows-account' })
    expect(screen.getByRole('heading').textContent).toBe(en.titleOne)
    press(en.details)
    expect(screen.getByText(en.protectionWindows)).toBeTruthy()
    // The user may be writing a message when the form appears.
    expect(document.activeElement).toBe(document.body)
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
    expect(screen.queryByText(en.grantCommands)).toBeNull()
    press(en.details)
    fireEvent.click(screen.getByRole('switch', { name: en.commands }))
    press(en.detailsHide)
    expect(screen.getByText(en.grantCommands)).toBeTruthy()
    press(en.save)
    await Promise.resolve()
    expect(answers).toEqual([{
      kind: 'submitted', commands: 'allow', values: [{ name: 'API_KEY', value: 'fake-value' }, { name: 'EXTRA', value: '' }],
    }])
  })

  it('starts from the choice already made for stored values, and lets the user take it back', async () => {
    const { answers } = show([item({ stored: true, commands: 'allow' })])
    expect(screen.getByText(en.grantCommands)).toBeTruthy()
    press(en.details)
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

  it('keeps what was typed while the user visits another session, and drops it with the answer', async () => {
    const { pending, answers } = show([item()])
    type('fake-value')
    cleanup()
    mount(pending)
    expect(field().value).toBe('fake-value')
    press(en.save)
    await Promise.resolve()
    expect(answers).toHaveLength(1)
    expect(pending.draft.values).toEqual({})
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
