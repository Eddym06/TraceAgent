// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MarkdownText } from './markdown-test-components.tsx'
import { setPathRefsService } from '../src/path-refs-service.ts'
import type { PathKind, PathRefsService } from '../src/path-refs-service.ts'
import type { MarkdownPathRefs } from '../src/markdown/PathRef.tsx'

const FOLDER = 'C:\\Users\\eddym\\Downloads\\CV y portafolio\\'
const FILE = `${FOLDER}Curriculum.pdf`

let dispose: (() => void) | undefined
afterEach(() => {
  cleanup()
  dispose?.()
  dispose = undefined
})

function install(kinds: Record<string, PathKind>): { stat: ReturnType<typeof vi.fn>; reveal: ReturnType<typeof vi.fn> } {
  const stat = vi.fn(async (paths: readonly string[]) => Object.fromEntries(paths.map(path => [path, kinds[path] ?? null])))
  const reveal = vi.fn(async () => true)
  const service: PathRefsService = { stat, reveal }
  dispose = setPathRefsService(service)
  return { stat, reveal }
}

const refs = (openFile = vi.fn()): MarkdownPathRefs => ({
  openFile,
  labels: { reveal: 'Show in file explorer', openFile: name => `Open ${name}` },
})

describe('paths written in a message', () => {
  it('makes a folder in prose a link that shows it in the file explorer', async () => {
    const { reveal } = install({ [FOLDER]: 'directory' })
    render(<MarkdownText text={`Los archivos están en ${FOLDER} desde ayer.`} pathRefs={refs()} />)
    const link = await screen.findByTitle('Show in file explorer')
    expect(link.textContent).toBe(FOLDER)
    act(() => { link.click() })
    expect(reveal).toHaveBeenCalledWith(FOLDER)
  })

  it('makes a file in a code span a chip with its name; clicking opens it and its path card shows it', async () => {
    const { reveal } = install({ [FILE]: 'file' })
    const openFile = vi.fn()
    render(<MarkdownText text={`El PDF es \`${FILE}\`.`} pathRefs={refs(openFile)} />)
    const chip = await screen.findByRole('button', { name: 'Open Curriculum.pdf' })
    expect(chip.textContent).toBe('Curriculum.pdf')
    act(() => { chip.click() })
    expect(openFile).toHaveBeenCalledWith(FILE)
    // The full path is the card under the chip; clicking it shows the file in the explorer.
    const path = screen.getByRole('button', { name: FILE })
    act(() => { path.click() })
    expect(reveal).toHaveBeenCalledWith(FILE)
  })

  it('asks the Host about every path in a message once, in one request', async () => {
    const { stat } = install({ [FOLDER]: 'directory', [FILE]: 'file' })
    render(<MarkdownText text={`Carpeta ${FOLDER} y archivo \`${FILE}\` y otra vez ${FOLDER}`} pathRefs={refs()} />)
    await screen.findByRole('button', { name: 'Open Curriculum.pdf' })
    expect(stat).toHaveBeenCalledTimes(1)
    expect(stat.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([FOLDER, FILE]))
  })

  it('leaves a path the Host says is not there as the plain text that was written', async () => {
    const { stat } = install({})
    const { container } = render(<MarkdownText text={`Quizá en ${FOLDER} o en \`${FILE}\``} pathRefs={refs()} />)
    await waitFor(() => { expect(stat).toHaveBeenCalled() })
    await waitFor(() => { expect(container.querySelectorAll('button')).toHaveLength(0) })
    expect(container.textContent).toContain(FOLDER)
    expect(container.querySelector('code')?.textContent).toBe(FILE)
  })

  it('reads the file names in a table as inside the folder named just before, when the Host says they exist', async () => {
    const pdf = FOLDER + 'Curriculum.pdf'
    const html = FOLDER + 'Curriculum.html'
    const { stat } = install({ [FOLDER]: 'directory', [pdf]: 'file', [html]: 'file' })
    const text = ['La pareja está en ' + FOLDER, '', '| Archivo | Tamaño |', '|---|---|', '| Curriculum.pdf | 394 KB |', '| Curriculum.html | 22.6 KB |', '| Otro.pdf | 1 KB |'].join('\n')
    render(<MarkdownText text={text} pathRefs={refs()} />)
    expect(await screen.findByRole('button', { name: 'Open Curriculum.pdf' })).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Open Curriculum.html' })).toBeTruthy()
    await waitFor(() => { expect(stat).toHaveBeenCalled() })
    // A name the Host does not find in that folder stays the text the author wrote.
    expect(screen.queryByRole('button', { name: 'Open Otro.pdf' })).toBeNull()
    expect(screen.getByText('Otro.pdf')).toBeTruthy()
  })

  it('dresses a path in a paragraph the parser has settled while the message is still streaming, and not the ones being written', async () => {
    install({ [FOLDER]: 'directory' })
    const { container } = render(
      <MarkdownText streaming text={`Los archivos están en ${FOLDER}\n\nSegundo párrafo.\n\nY ahora sigo escribiendo en ${FOLDER}`} pathRefs={refs()} />,
    )
    const links = await screen.findAllByTitle('Show in file explorer')
    expect(links).toHaveLength(1)
    expect(container.textContent).toContain(`Y ahora sigo escribiendo en ${FOLDER}`)
  })

  it('does nothing without a service, without an owner, while streaming, or inside a link', async () => {
    const plain = render(<MarkdownText text={`En ${FOLDER}`} pathRefs={refs()} />)
    expect(plain.container.querySelectorAll('button')).toHaveLength(0)
    cleanup()

    install({ [FOLDER]: 'directory' })
    const ownerless = render(<MarkdownText text={`En ${FOLDER}`} />)
    await Promise.resolve()
    expect(ownerless.container.querySelectorAll('button')).toHaveLength(0)
    cleanup()

    const streaming = render(<MarkdownText text={`En ${FOLDER}`} pathRefs={refs()} streaming />)
    await Promise.resolve()
    expect(streaming.container.querySelectorAll('button')).toHaveLength(0)
    cleanup()

    const linked = render(<MarkdownText text={`[ver ${FILE}](https://example.com/x)`} pathRefs={refs()} />)
    await Promise.resolve()
    expect(linked.container.querySelector('[title="Show in file explorer"]')).toBeNull()
  })
})
