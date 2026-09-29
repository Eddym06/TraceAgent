// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SkillsSettingsTab } from '../src/client/SkillsSettingsTab.tsx'
import type { SkillsSettingsTabInjected, SkillsSettingsTabProps } from '../src/client/SkillsSettingsTab.tsx'
import { en, type SkillsLocaleKey } from '../src/client/locales.ts'

afterEach(cleanup)

const t = ((key: SkillsLocaleKey, params?: Record<string, string | number>): string =>
  Object.entries(params ?? {}).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    en[key],
  )) as SkillsSettingsTabProps['t']

const SNAPSHOT = {
  root: 'C:/home/.dsh/skills',
  skills: [
    { name: 'release-notes', description: 'Writes release notes.', source: 'user-dsh', path: 'p', managed: true, modelInvocable: true },
    { name: 'badge', description: 'Adds badges.', source: 'bundled', path: '', managed: false, modelInvocable: true },
  ],
}

function bench(overrides: Partial<SkillsSettingsTabInjected> = {}) {
  const injected = {
    list: vi.fn().mockResolvedValue(SNAPSHOT),
    create: vi.fn().mockResolvedValue({ ok: true, name: 'new-skill' }),
    remove: vi.fn().mockResolvedValue({ ok: true, name: 'release-notes' }),
    describe: vi.fn().mockResolvedValue({ ok: true, name: 'release-notes' }),
    ...overrides,
  }
  render(<SkillsSettingsTab {...({ t, ...injected } as unknown as SkillsSettingsTabProps)} />)
  return injected
}

describe('SkillsSettingsTab', () => {
  it('lists this installation\'s skills as editable and other sources as read-only', async () => {
    bench()
    const mine = (await screen.findByText('release-notes')).closest('li')!
    expect(mine.querySelector('textarea')).not.toBeNull()
    const other = screen.getByText('badge').closest('li')!
    expect(other.querySelector('textarea')).toBeNull()
    expect(other.textContent).toContain(en.readOnly)
    expect(other.textContent).toContain('Adds badges.')
    expect(screen.getByText('C:/home/.dsh/skills')).toBeTruthy()
  })

  it('shows the empty state and a retryable failure', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce({ root: 'r', skills: [] })
      .mockRejectedValueOnce(new Error('offline'))
    bench({ list })
    expect(await screen.findByText(en.empty)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.refresh }))
    expect(await screen.findByText(en.error)).toBeTruthy()
    list.mockResolvedValue(SNAPSHOT)
    fireEvent.click(screen.getByRole('button', { name: en.retry }))
    expect(await screen.findByText('release-notes')).toBeTruthy()
  })

  it('creates a skill from the form with an optional description', async () => {
    const injected = bench()
    await screen.findByText('release-notes')
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.change(screen.getByLabelText(en.fieldName), { target: { value: ' new-skill ' } })
    fireEvent.change(screen.getByLabelText(en.fieldBody), { target: { value: 'Do the thing.' } })
    fireEvent.click(screen.getByRole('button', { name: en.submit }))
    await waitFor(() => { expect(injected.create).toHaveBeenCalledWith({ name: 'new-skill', description: '', body: 'Do the thing.' }) })
    expect(await screen.findByText(en.added)).toBeTruthy()
  })

  it('keeps the form open and shows the reason when creation is refused', async () => {
    bench({ create: vi.fn().mockResolvedValue({ ok: false, error: 'already exists' }) })
    await screen.findByText('release-notes')
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.change(screen.getByLabelText(en.fieldName), { target: { value: 'x' } })
    fireEvent.change(screen.getByLabelText(en.fieldBody), { target: { value: 'y' } })
    fireEvent.click(screen.getByRole('button', { name: en.submit }))
    expect((await screen.findByRole('alert')).textContent).toBe('Action failed: already exists')
  })

  it('saves an edited description and asks the model for one on request', async () => {
    const injected = bench()
    const row = (await screen.findByText('release-notes')).closest('li')!
    fireEvent.change(row.querySelector('textarea')!, { target: { value: 'Changelog helper.' } })
    fireEvent.click([...row.querySelectorAll('button')].find(button => button.textContent === en.saveDescription)!)
    await waitFor(() => { expect(injected.describe).toHaveBeenCalledWith('release-notes', 'Changelog helper.') })
    fireEvent.click([...row.querySelectorAll('button')].find(button => button.textContent === en.generateDescription)!)
    await waitFor(() => { expect(injected.describe).toHaveBeenCalledWith('release-notes') })
  })

  it('deletes a skill only after a second confirming press', async () => {
    const injected = bench()
    const row = (await screen.findByText('release-notes')).closest('li')!
    const button = () => [...row.querySelectorAll('button')].find(b => b.textContent === en.remove || b.textContent === en.removeConfirm)!
    fireEvent.click(button())
    expect(injected.remove).not.toHaveBeenCalled()
    fireEvent.click(button())
    await waitFor(() => { expect(injected.remove).toHaveBeenCalledWith('release-notes') })
  })
})
