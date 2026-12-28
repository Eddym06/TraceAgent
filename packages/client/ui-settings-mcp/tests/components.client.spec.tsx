// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { McpSettingsTab } from '../src/client/McpSettingsTab.tsx'
import type { McpSettingsTabInjected, McpSettingsTabProps } from '../src/client/McpSettingsTab.tsx'
import { en, type McpLocaleKey } from '../src/client/locales.ts'

afterEach(cleanup)

const t = ((key: McpLocaleKey, params?: Record<string, string | number>): string =>
  Object.entries(params ?? {}).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    en[key],
  )) as McpSettingsTabProps['t']

const ROWS = [
  {
    id: 'mcp-fetch', serverName: 'fetch', transport: 'stdio', command: 'uvx', args: ['mcp-server-fetch'],
    url: '', envKeys: [], secretNames: [], problem: '', description: '', toolCount: 1, toolTokens: 120,
  },
  {
    id: 'mcp-web', serverName: 'web', transport: 'streamable-http', command: '', args: [],
    url: 'https://example.com/mcp', envKeys: ['TOKEN'], description: 'Reads the web.', toolCount: 0, toolTokens: 0,
  },
]

function bench(overrides: Partial<McpSettingsTabInjected> = {}) {
  const injected = {
    list: vi.fn().mockResolvedValue({ path: 'C:/home/.ta/profiles/web/cordis.patch.yml', rows: ROWS }),
    add: vi.fn().mockResolvedValue({ ok: true, rowId: 'mcp-new', describing: true }),
    remove: vi.fn().mockResolvedValue({ ok: true, rowId: 'mcp-fetch' }),
    describe: vi.fn().mockResolvedValue({ ok: true, rowId: 'mcp-fetch' }),
    ...overrides,
  }
  render(<McpSettingsTab {...({ t, ...injected } as unknown as McpSettingsTabProps)} />)
  return injected
}

describe('McpSettingsTab', () => {
  it('lists servers with live connection state, launch line, and the patch file', async () => {
    bench()
    const fetchRow = (await screen.findByText('fetch')).closest('li')!
    expect(fetchRow.textContent).toContain('Tools: 1')
    expect(fetchRow.textContent).toContain('uvx mcp-server-fetch')
    const webRow = screen.getByText('web').closest('li')!
    expect(webRow.textContent).toContain('Not connected')
    expect(webRow.textContent).toContain('https://example.com/mcp')
    expect(webRow.textContent).toContain('TOKEN')
    expect(screen.getByText('C:/home/.ta/profiles/web/cordis.patch.yml')).toBeTruthy()
  })

  it('shows the empty state and the retryable failure state', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce({ path: 'p', rows: [] })
      .mockRejectedValueOnce(new Error('offline'))
    bench({ list })
    expect(await screen.findByText(en.empty)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.refresh }))
    expect(await screen.findByText(en.error)).toBeTruthy()
    list.mockResolvedValue({ path: 'p', rows: ROWS })
    fireEvent.click(screen.getByRole('button', { name: en.retry }))
    expect(await screen.findByText('fetch')).toBeTruthy()
  })

  it('adds a stdio server from the form and reports that a description will be written', async () => {
    const injected = bench()
    await screen.findByText('fetch')
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.change(screen.getByLabelText(en.fieldServerName), { target: { value: ' files ' } })
    fireEvent.change(screen.getByLabelText(en.fieldCommand), { target: { value: 'npx' } })
    fireEvent.change(screen.getByLabelText(en.fieldArgs), { target: { value: '-y\n srv \n' } })
    fireEvent.click(screen.getByRole('button', { name: en.submit }))
    await waitFor(() => { expect(injected.add).toHaveBeenCalledOnce() })
    expect(vi.mocked(injected.add).mock.calls[0]![0]).toMatchObject({ serverName: 'files', transport: 'stdio', command: 'npx', args: ['-y', 'srv'] })
    expect(await screen.findByText(en.addedDescribing)).toBeTruthy()
  })

  it('shows a refused add inline and keeps the form open', async () => {
    const injected = bench({ add: vi.fn().mockResolvedValue({ ok: false, error: 'already exists' }) })
    await screen.findByText('fetch')
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.change(screen.getByLabelText(en.fieldServerName), { target: { value: 'fetch' } })
    fireEvent.click(screen.getByRole('button', { name: en.submit }))
    expect((await screen.findByRole('alert')).textContent).toBe('Action failed: already exists')
    expect(injected.add).toHaveBeenCalledOnce()
    expect(screen.getByLabelText(en.fieldServerName)).toBeTruthy()
  })

  it('saves an edited description and asks the model for one on request', async () => {
    const injected = bench()
    const row = (await screen.findByText('web')).closest('li')!
    const box = row.querySelector('textarea')!
    fireEvent.change(box, { target: { value: 'Reads pages.' } })
    fireEvent.click(row.querySelector('button')!)
    await waitFor(() => { expect(injected.describe).toHaveBeenCalledWith('mcp-web', 'Reads pages.') })

    const other = screen.getByText('fetch').closest('li')!
    fireEvent.click([...other.querySelectorAll('button')].find(button => button.textContent === en.generateDescription)!)
    await waitFor(() => { expect(injected.describe).toHaveBeenCalledWith('mcp-fetch') })
  })

  it('removes a server only after a second confirming press', async () => {
    const injected = bench()
    const row = (await screen.findByText('fetch')).closest('li')!
    const removeButton = () => [...row.querySelectorAll('button')].find(button => button.textContent === en.remove || button.textContent === en.removeConfirm)!
    fireEvent.click(removeButton())
    expect(injected.remove).not.toHaveBeenCalled()
    expect(removeButton().textContent).toBe(en.removeConfirm)
    fireEvent.click(removeButton())
    await waitFor(() => { expect(injected.remove).toHaveBeenCalledWith('mcp-fetch') })
  })
})
