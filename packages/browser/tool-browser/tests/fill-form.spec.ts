import { describe, expect, it } from 'vitest'
import { planField } from '../src/fill-form.ts'
import type { Elem } from '../src/observe.ts'

const elem = (fields: Partial<Elem>): Elem => ({ id: 7, uid: 7, role: 'textbox', name: 'Field', tag: 'input', ...fields } as unknown as Elem)

describe('planField', () => {
  it('types into text boxes, search boxes, number fields and editable comboboxes', () => {
    expect(planField(elem({}), 'Ana')).toEqual({ kind: 'fill', text: 'Ana' })
    expect(planField(elem({ role: 'searchbox' }), 'clima')).toEqual({ kind: 'fill', text: 'clima' })
    expect(planField(elem({ role: 'spinbutton' }), '3')).toEqual({ kind: 'fill', text: '3' })
    expect(planField(elem({ role: 'combobox', tag: 'input' }), 'Santo Domingo')).toEqual({ kind: 'fill', text: 'Santo Domingo' })
  })

  it('picks an option in a real select list', () => {
    expect(planField(elem({ role: 'combobox', tag: 'select' }), 'Spain')).toEqual({ kind: 'select', option: 'Spain' })
  })

  it('reads true and false for checkboxes and switches, in English or Spanish', () => {
    expect(planField(elem({ role: 'checkbox' }), 'true')).toEqual({ kind: 'check', on: true })
    expect(planField(elem({ role: 'switch' }), 'Sí')).toEqual({ kind: 'check', on: true })
    expect(planField(elem({ role: 'checkbox' }), 'false')).toEqual({ kind: 'check', on: false })
    expect(planField(elem({ role: 'checkbox' }), 'maybe')).toHaveProperty('error')
  })

  it('turns a radio button on but never off', () => {
    expect(planField(elem({ role: 'radio' }), 'true')).toEqual({ kind: 'check', on: true })
    expect(planField(elem({ role: 'radio' }), 'false')).toHaveProperty('error')
  })

  it('refuses disabled and read-only fields, file pickers and buttons with a reason', () => {
    expect(planField(elem({ disabled: true }), 'x')).toEqual({ error: '[7] is disabled.' })
    expect(planField(elem({ readOnly: true }), 'x')).toEqual({ error: '[7] is read-only.' })
    expect(planField(elem({ role: 'file' }), 'a.pdf')).toEqual({ error: '[7] is a file picker; use browser_upload for it.' })
    expect(planField(elem({ role: 'button' }), 'x')).toEqual({ error: '[7] is a button, not a field; use browser_click for it.' })
  })
})
