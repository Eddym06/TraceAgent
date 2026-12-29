// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SessionProjectError } from '@eddym06/traceagent-api-session-controller/client'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/en.ts'
import { RemoteError } from '@eddym06/traceagent-typert-protocol'
import type { ProjectDockProps } from '../src/client/contract/slots.ts'
import { ProjectDock, suggestedProjectName } from '../src/client/ProjectDock.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

type Plan = Awaited<ReturnType<ProjectDockProps['plan']>>
const emptyPlan: Plan = { parent: '/home/u/TraceAgent', own: [], shared: [], incomplete: false }

interface Options {
  summary?: object | null
  quickStartPath?: string | undefined
  running?: boolean
  plan?: ProjectDockProps['plan']
  create?: ProjectDockProps['create']
  dismissed?: boolean
}

function mount(options: Options = {}) {
  const create = vi.fn(options.create ?? (() => Promise.resolve()))
  const dismiss = vi.fn()
  const state = { running: options.running ?? false }
  const summary = options.summary === null
    ? undefined
    : { cwd: '/quick', blank: false, title: 'Make a calculator', ...options.summary }
  const select = <T,>(value: T) => <S,>(selector: (value: T) => S): S => selector(value)
  const element = () => (
    <ProjectDock {...{
      sessionId: 's1',
      useSession: select(state),
      useSessions: select({ byId: { s1: summary } }),
      useWorkspaces: select({ quickStartPath: 'quickStartPath' in options ? options.quickStartPath : '/quick' }),
      plan: options.plan ?? (() => Promise.resolve(emptyPlan)),
      create, dismiss,
      isDismissed: () => options.dismissed ?? false,
      t: makeTranslate(en, commonEn),
    } as unknown as ProjectDockProps} />
  )
  const view = render(element())
  return { create, dismiss, state, rerender: () => { view.rerender(element()) } }
}

const card = () => document.querySelector('[data-project-card]')
const nameField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Project name' })
const createButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Create project' })
async function openDialog(): Promise<void> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Turn into a project' })) })
}
const refusal = (...[error]: ConstructorParameters<typeof SessionProjectError>) =>
  () => Promise.reject(new SessionProjectError(error))

describe('suggestedProjectName', () => {
  it('keeps whole words that every platform accepts', () => {
    expect(suggestedProjectName(undefined)).toBe('')
    expect(suggestedProjectName('What is a/b: test?')).toBe('What is a b test')
    expect(suggestedProjectName('Make me a calculator with a history panel and themes')).toBe('Make me a calculator with a history')
    expect(suggestedProjectName('x'.repeat(60))).toBe('x'.repeat(40))
    expect(suggestedProjectName('Done...')).toBe('Done')
  })
})

describe('ProjectDock', () => {
  it.each([
    ['an unknown session', { summary: null }],
    ['a Host without quick start', { quickStartPath: undefined }],
    ['another workspace', { summary: { cwd: '/other' } }],
    ['an empty conversation', { summary: { blank: true } }],
    ['a subagent', { summary: { origin: 'subagent' } }],
    ['a running agent', { running: true }],
    ['a hidden card', { dismissed: true }],
  ] satisfies [string, Options][])('shows nothing for %s', (_case, options) => {
    mount(options)
    expect(card()).toBeNull()
  })

  it('hides for good when dismissed', () => {
    const b = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Hide this suggestion' }))
    expect(b.dismiss).toHaveBeenCalledOnce()
    expect(card()).toBeNull()
  })

  it('shows what goes along and creates the project under the typed name', async () => {
    const plan = Promise.withResolvers<Plan>()
    const b = mount({ plan: () => plan.promise })
    await openDialog()
    expect(nameField().value).toBe('Make a calculator')
    expect(screen.getByRole('status').textContent).toBe('Checking the files…')
    fireEvent.keyDown(nameField(), { key: 'Enter' })
    expect(b.create).not.toHaveBeenCalled()
    await act(async () => { plan.resolve({ ...emptyPlan, own: ['calc.html'], shared: ['a.txt', 'b.txt'], incomplete: true }) })
    const text = screen.getByRole('dialog').textContent
    expect(text).toContain('Location: /home/u/TraceAgent/Make a calculator')
    expect(text).toContain('1 file moves to the project')
    expect(text).toContain('2 files are copied')
    expect(text).toContain('may have made other files')

    fireEvent.change(nameField(), { target: { value: '  Calc ' } })
    await act(async () => { fireEvent.click(createButton()) })
    expect(b.create).toHaveBeenCalledExactlyOnceWith('Calc')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('counts several moved files and one copied file, in a Windows path', async () => {
    mount({ plan: () => Promise.resolve({ ...emptyPlan, parent: 'C:\\', own: ['a', 'b'], shared: ['c'] }) })
    await openDialog()
    const text = screen.getByRole('dialog').textContent
    expect(text).toContain('Location: C:\\Make a calculator')
    expect(text).toContain('2 files move to the project')
    expect(text).toContain('1 file is copied')
  })

  it('confirms with Enter outside an input-method composition and stays open while creating', async () => {
    const pending = Promise.withResolvers<undefined>()
    const b = mount({ create: () => pending.promise })
    await openDialog()
    expect(screen.getByRole('dialog').textContent).toContain('No recorded files to take')
    fireEvent.focus(nameField())
    fireEvent.compositionStart(nameField())
    fireEvent.keyDown(nameField(), { key: 'Enter' })
    fireEvent.compositionEnd(nameField())
    fireEvent.keyDown(nameField(), { key: 'a' })
    expect(b.create).not.toHaveBeenCalled()
    fireEvent.keyDown(nameField(), { key: 'Enter' })
    expect(b.create).toHaveBeenCalledOnce()
    expect(nameField().disabled).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeNull()
    await act(async () => { pending.resolve(undefined) })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('needs a name and closes on Cancel', async () => {
    mount({ summary: { title: undefined } })
    await openDialog()
    expect(createButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('explains refusals in the dialog and lets the user try again', async () => {
    const b = mount({ create: refusal(new RemoteError('session/project-exists', 'taken', { path: '/x' })) })
    await openDialog()
    await act(async () => { fireEvent.click(createButton()) })
    expect(screen.getByRole('alert').textContent).toBe('A folder with that name already exists. Choose another name.')
    expect(createButton().disabled).toBe(false)
    fireEvent.change(nameField(), { target: { value: 'Another' } })
    expect(screen.queryByRole('alert')).toBeNull()
    // A turn that starts meanwhile must not take the open dialog away.
    b.state.running = true
    b.rerender()
    expect(screen.queryByRole('dialog')).not.toBeNull()
  })

  it.each([
    [new SessionProjectError(new RemoteError('gateway/internal', 'disk full', {})), 'disk full'],
    [new Error('connection lost'), 'connection lost'],
  ])('shows an unexpected plan failure as it is', async (reason, message) => {
    mount({ plan: () => Promise.reject(reason) })
    await openDialog()
    expect(screen.getByRole('alert').textContent).toContain(message)
    fireEvent.change(nameField(), { target: { value: 'Another' } })
    expect(screen.getByRole('alert').textContent).toContain(message)
    expect(createButton().disabled).toBe(true)
  })
})
