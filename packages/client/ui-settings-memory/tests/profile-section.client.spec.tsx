// @vitest-environment jsdom
/** "Your profile": what is shown, and what each control asks the Host for. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProfileSection } from '../src/client/ProfileSection.tsx'
import type { ProfileSectionProps } from '../src/client/ProfileSection.tsx'

afterEach(cleanup)

const view = (over: object = {}) => ({
  enabled: true,
  traits: [{ dimension: 'name', value: 'Marta', updatedAt: '' }],
  dimensions: ['name'],
  ...over,
})

function mount(getProfile: () => Promise<unknown> = async () => view()) {
  const setTrait = vi.fn(async () => view({ traits: [] }))
  const setEnabled = vi.fn(async () => view({ enabled: false }))
  render(<ProfileSection {...({ getProfile, setTrait, setEnabled, t: (key: string) => key } as unknown as ProfileSectionProps)} />)
  return { setTrait, setEnabled }
}

const click = (name: string) => { fireEvent.click(screen.getByRole('button', { name })) }

describe('ProfileSection', () => {
  it('corrects a trait, or leaves it when cancelled', async () => {
    const { setTrait } = mount()
    expect(screen.getByRole('status').textContent).toBe('profileLoading')
    await screen.findByText('Marta')
    click('profileEdit')
    click('profileCancel')
    expect(setTrait).not.toHaveBeenCalled()
    click('profileEdit')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Marta R.' } })
    click('profileSave')
    expect(setTrait).toHaveBeenCalledWith('name', 'Marta R.')
    await screen.findByText('profileEmpty')
  })

  it('deletes a trait by saving it empty', async () => {
    const { setTrait } = mount()
    await screen.findByText('Marta')
    click('profileDelete')
    expect(setTrait).toHaveBeenCalledWith('name', '')
  })

  it('switches the profile off', async () => {
    const { setEnabled } = mount()
    await screen.findByText('Marta')
    fireEvent.click(screen.getByRole('switch'))
    expect(setEnabled).toHaveBeenCalledWith(false)
    await screen.findByText('profileOff')
    expect(screen.getByText('profileOffShort')).toBeTruthy()
  })

  it('offers a retry when the profile cannot be read', async () => {
    const getProfile = vi.fn<() => Promise<unknown>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(view())
    mount(getProfile)
    await screen.findByRole('alert')
    click('retry')
    await screen.findByText('Marta')
  })
})
