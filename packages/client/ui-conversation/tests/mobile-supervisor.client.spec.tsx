// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en } from '../src/client/locales.ts'
import { speechRecognizer, startDictation, type Recognizer } from '../src/client/mobile/speech.ts'
import { statusView } from '../src/client/mobile/status.ts'
import { MobileHeader } from '../src/client/mobile/MobileHeader.tsx'
import { StatusStrip } from '../src/client/mobile/StatusStrip.tsx'
import { VoiceButton } from '../src/client/mobile/VoiceButton.tsx'

const t = makeTranslate(en) as never

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** A controllable stand-in for the browser's recognition engine. */
class FakeRecognizer implements Recognizer {
  static last: FakeRecognizer | undefined
  static failStart = false
  lang = ''
  continuous = false
  interimResults = false
  onresult: Recognizer['onresult'] = null
  onerror: Recognizer['onerror'] = null
  onend: Recognizer['onend'] = null
  stopped = false
  constructor() { FakeRecognizer.last = this }
  start(): void { if (FakeRecognizer.failStart) throw new Error('InvalidStateError') }
  stop(): void { this.stopped = true; this.onend?.() }
  abort(): void { this.onend?.() }
  say(...phrases: { text: string; final: boolean }[]): void {
    const results = phrases.map(({ text, final }) => Object.assign([{ transcript: text }], { isFinal: final })) as never
    this.onresult?.({ resultIndex: 0, results: Object.assign(results, { length: phrases.length }) })
  }
}

beforeEach(() => {
  FakeRecognizer.last = undefined
  FakeRecognizer.failStart = false
})

describe('speech', () => {
  it('finds the standard or the prefixed constructor, or nothing', () => {
    class A { readonly tag = 'a' }
    class B { readonly tag = 'b' }
    expect(speechRecognizer({ SpeechRecognition: A, webkitSpeechRecognition: B })).toBe(A)
    expect(speechRecognizer({ webkitSpeechRecognition: B })).toBe(B)
    expect(speechRecognizer({})).toBeUndefined()
  })

  it('reports finalized phrases and the interim one, and ends as done', () => {
    const onFinal = vi.fn()
    const onInterim = vi.fn()
    const onEnd = vi.fn()
    const run = startDictation(FakeRecognizer, 'es-MX', { onFinal, onInterim, onEnd })!
    const engine = FakeRecognizer.last!
    expect(engine).toMatchObject({ lang: 'es-MX', continuous: true, interimResults: true })
    engine.say({ text: 'hola', final: true }, { text: ' mun', final: false })
    expect(onFinal).toHaveBeenCalledWith('hola')
    expect(onInterim).toHaveBeenCalledWith(' mun')
    run.stop()
    expect(onEnd).toHaveBeenCalledWith('done')
  })

  it('skips holes in the result list', () => {
    const onFinal = vi.fn()
    startDictation(FakeRecognizer, 'en', { onFinal, onInterim: () => {}, onEnd: () => {} })
    FakeRecognizer.last!.onresult!({ resultIndex: 0, results: { length: 1 } })
    expect(onFinal).not.toHaveBeenCalled()
  })

  it.each([
    ['not-allowed', 'denied'],
    ['service-not-allowed', 'denied'],
    ['network', 'failed'],
    ['no-speech', 'done'],
    ['aborted', 'done'],
  ])('maps the %s error to %s', (error, reason) => {
    const onEnd = vi.fn()
    startDictation(FakeRecognizer, 'en', { onFinal: () => {}, onInterim: () => {}, onEnd })
    FakeRecognizer.last!.onerror!({ error })
    FakeRecognizer.last!.onend!()
    expect(onEnd).toHaveBeenCalledWith(reason)
  })

  it('returns undefined when the engine refuses to start', () => {
    FakeRecognizer.failStart = true
    expect(startDictation(FakeRecognizer, 'en', { onFinal: () => {}, onInterim: () => {}, onEnd: () => {} })).toBeUndefined()
  })
})

describe('VoiceButton', () => {
  const mount = (over: Partial<Parameters<typeof VoiceButton>[0]> = {}) => {
    const onText = vi.fn()
    const onNotice = vi.fn()
    render(<VoiceButton onText={onText} onNotice={onNotice} startLabel="Dictate" stopLabel="Stop dictation" {...over} />)
    return { onText, onNotice }
  }

  it('says so when the browser has no speech recognition', () => {
    const { onNotice } = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    expect(onNotice).toHaveBeenCalledWith('unsupported')
  })

  it('listens, hands over trimmed phrases, and stops on a second tap', () => {
    vi.stubGlobal('SpeechRecognition', FakeRecognizer)
    document.documentElement.lang = 'es'
    const { onText, onNotice } = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    expect(FakeRecognizer.last!.lang).toBe('es')
    const stop = screen.getByRole('button', { name: 'Stop dictation' })
    expect(stop.getAttribute('data-listening')).toBe('true')
    act(() => { FakeRecognizer.last!.say({ text: '  agrega una prueba ', final: true }) })
    expect(onText).toHaveBeenCalledWith('agrega una prueba')
    fireEvent.click(stop)
    expect(FakeRecognizer.last!.stopped).toBe(true)
    expect(screen.getByRole('button', { name: 'Dictate' }).getAttribute('data-listening')).toBeNull()
    expect(onNotice).not.toHaveBeenCalled()
    document.documentElement.lang = ''
  })

  it('falls back to the browser language and reports a denied microphone', () => {
    vi.stubGlobal('webkitSpeechRecognition', FakeRecognizer)
    const { onNotice } = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    expect(FakeRecognizer.last!.lang).toBe(navigator.language)
    act(() => { FakeRecognizer.last!.onerror!({ error: 'not-allowed' }); FakeRecognizer.last!.onend!() })
    expect(onNotice).toHaveBeenCalledWith('denied')
  })

  it('names a missing microphone, and points the desktop application to the system dictation', () => {
    vi.stubGlobal('webkitSpeechRecognition', FakeRecognizer)
    const browser = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    act(() => { FakeRecognizer.last!.onerror!({ error: 'audio-capture' }); FakeRecognizer.last!.onend!() })
    expect(browser.onNotice).toHaveBeenCalledWith('noMicrophone')
    cleanup()

    vi.stubGlobal('traceagentDesktop', {})
    FakeRecognizer.last = undefined
    const desktop = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    expect(desktop.onNotice).toHaveBeenCalledWith('desktop')
    expect(FakeRecognizer.last).toBeUndefined()
  })

  it('stays idle when the engine will not start, and releases the microphone on unmount', () => {
    vi.stubGlobal('SpeechRecognition', FakeRecognizer)
    FakeRecognizer.failStart = true
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    expect(screen.getByRole('button', { name: 'Dictate' }).getAttribute('aria-pressed')).toBe('false')
    cleanup()
    FakeRecognizer.failStart = false
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    const engine = FakeRecognizer.last!
    cleanup()
    expect(engine.stopped).toBe(true)
  })

  it('keeps focus in the composer on press and respects disabled', () => {
    mount({ className: 'extra' })
    const button = screen.getByRole('button', { name: 'Dictate' })
    expect(button.className).toContain('extra')
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    button.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    cleanup()
    mount({ disabled: true })
    expect(screen.getByRole('button', { name: 'Dictate' }).hasAttribute('disabled')).toBe(true)
  })
})

describe('statusView', () => {
  const todos = [
    { content: 'Read files', status: 'completed' as const },
    { content: 'Edit InputBar', status: 'in_progress' as const },
    { content: 'Run tests', status: 'pending' as const },
  ]

  it('is idle when nothing runs and waiting whenever an approval is pending', () => {
    expect(statusView(false, false, undefined).state).toBe('idle')
    expect(statusView(true, true, undefined)).toMatchObject({ state: 'wait', headline: { key: 'mobile.status.waiting' } })
  })

  it('names the active task and counts steps from the plan', () => {
    expect(statusView(true, false, todos)).toEqual({
      state: 'run', headline: { text: 'Edit InputBar' }, step: { done: 2, total: 3 }, progress: 1 / 3,
    })
  })

  it('falls back to a generic headline without a plan or an active task', () => {
    expect(statusView(true, false, undefined)).toMatchObject({ headline: { key: 'mobile.status.working' }, step: undefined, progress: undefined })
    expect(statusView(true, false, [{ content: 'x', status: 'completed' }])).toMatchObject({
      headline: { key: 'mobile.status.working' }, step: { done: 1, total: 1 }, progress: 1,
    })
  })
})

describe('StatusStrip', () => {
  const base = { headline: 'Working', detail: '', progress: undefined, startedAt: undefined, stopLabel: 'Stop', onStop: undefined } as const

  it('renders nothing while idle', () => {
    const { container } = render(<StatusStrip {...base} state="idle" />)
    expect(container.firstChild).toBeNull()
  })

  it('shows a ticking clock with the detail and a Stop button while running', () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    const onStop = vi.fn()
    render(<StatusStrip {...base} state="run" detail="Step 2 of 5" progress={0.4} startedAt={4_000} onStop={onStop} />)
    expect(screen.getByRole('status').textContent).toContain('0:06 · Step 2 of 5')
    expect(screen.getByRole('status').getAttribute('data-determinate')).toBe('true')
    act(() => { vi.advanceTimersByTime(2_000) })
    expect(screen.getByRole('status').textContent).toContain('0:08')
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(onStop).toHaveBeenCalledOnce()
  })

  it('hides Stop while waiting and omits the meta line without a clock or detail', () => {
    render(<StatusStrip {...base} state="wait" headline="Waiting" onStop={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('Waiting')
    expect(screen.getByRole('status').getAttribute('data-determinate')).toBeNull()
  })
})

describe('MobileHeader', () => {
  it('shows the title, the connection caption and the trailing controls', () => {
    render(<MobileHeader title="Fix the build" connection="connected" running={false} trailing={<button type="button">Background</button>} t={t} />)
    expect(screen.getByText('Fix the build')).toBeTruthy()
    expect(screen.getByText('Connected')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Background' })).toBeTruthy()
  })

  it.each([['connecting', 'Connecting…'], ['disconnected', 'Offline']] as const)('names the %s state', (state, text) => {
    render(<MobileHeader title="T" connection={state} running t={t} trailing={null} />)
    expect(screen.getByText(text).getAttribute('data-connection')).toBe(state)
  })

  it('omits the caption before the first connection outcome', () => {
    const { container } = render(<MobileHeader title="T" connection={undefined} running={false} t={t} trailing={null} />)
    expect(container.querySelector('[data-connection]')).toBeNull()
  })
})
