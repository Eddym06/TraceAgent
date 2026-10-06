// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { SafetyCopies } from '../src/client/SafetyCopies.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en)
const entry = { ref: 'refs/traceagent/backup/20261006T120100Z', takenAt: '2026-10-06T12:01:00Z', files: 3 }

/** Open the fold as a click would; jsdom then fires `toggle` itself, as a browser does. */
function open(container: HTMLElement): void {
  const details = container.querySelector('details') as HTMLDetailsElement
  act(() => { details.open = true })
}

describe('SafetyCopies', () => {
  it('reads nothing until it is opened, then lists the copies', async () => {
    const list = vi.fn().mockResolvedValue({ available: true, entries: [entry] })
    const { container, findByText } = render(<SafetyCopies t={t} list={list} restore={vi.fn()} />)
    expect(list).not.toHaveBeenCalled()
    open(container)
    expect(await findByText('3 files')).toBeTruthy()
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('says so when there are no copies, and when they cannot be read', async () => {
    const empty = render(<SafetyCopies t={t} list={vi.fn().mockResolvedValue({ available: true, entries: [] })} restore={vi.fn()} />)
    open(empty.container)
    expect(await empty.findByText(en['git.safety.empty'])).toBeTruthy()
    cleanup()
    const broken = render(<SafetyCopies t={t} list={vi.fn().mockRejectedValue(new Error('x'))} restore={vi.fn()} />)
    open(broken.container)
    expect((await broken.findByRole('alert')).textContent).toBe(en['git.safety.failed'])
  })

  it('restores the chosen copy and reports where it went, or that it failed', async () => {
    const restore = vi.fn()
      .mockResolvedValueOnce({ directory: '.traceagent-restore/20261006T120100Z', files: 3 })
      .mockResolvedValueOnce(undefined)
    const { container, findByText, findByRole, getByRole } = render(
      <SafetyCopies t={t} list={vi.fn().mockResolvedValue({ available: true, entries: [entry] })} restore={restore} />,
    )
    open(container)
    await findByText('3 files')
    act(() => { getByRole('button', { name: en['git.safety.restore'] }).click() })
    expect(restore).toHaveBeenCalledWith(entry.ref)
    expect(await findByText('Restored 3 files into .traceagent-restore/20261006T120100Z')).toBeTruthy()
    act(() => { getByRole('button', { name: en['git.safety.restore'] }).click() })
    expect((await findByRole('alert')).textContent).toBe(en['git.safety.restoreFailed'])
  })
})
