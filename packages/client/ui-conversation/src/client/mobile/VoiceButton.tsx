import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { inDesktopApplication, speechRecognizer, startDictation, type Dictation } from './speech.ts'
import css from './VoiceButton.module.css'

/** Props of {@link VoiceButton}. */
export interface VoiceButtonProps {
  /** Insert one finalized phrase into the draft. */
  readonly onText: (text: string) => void
  /** Report a message the user should see: no speech service here, denied or missing microphone, engine failure. */
  readonly onNotice: (kind: 'desktop' | 'unsupported' | 'denied' | 'noMicrophone' | 'failed') => void
  /** Accessible name while idle. */
  readonly startLabel: string
  /** Accessible name while listening. */
  readonly stopLabel: string
  /** Disable the control (a locked composer). */
  readonly disabled?: boolean | undefined
  readonly className?: string | undefined
}

/** Page language for the recognition engine. */
function pageLanguage(): string {
  return document.documentElement.lang || navigator.language
}

/**
 * Microphone button that dictates into the composer through the Web Speech API.
 * While listening it pulses and each finalized phrase is handed to `onText`; a browser without the API
 * reports `unsupported` instead of failing silently, and the desktop application names the system's own dictation.
 * @param props - insertion and notice callbacks plus labels.
 * @returns the mic button.
 */
export function VoiceButton({ onText, onNotice, startLabel, stopLabel, disabled = false, className }: VoiceButtonProps) {
  const [listening, setListening] = useState(false)
  const run = useRef<Dictation | undefined>(undefined)
  const callbacks = useRef({ onText, onNotice })
  callbacks.current = { onText, onNotice }

  // Unmounting mid-dictation must release the microphone.
  useEffect(() => () => { run.current?.stop() }, [])

  const toggle = (): void => {
    if (run.current !== undefined) {
      run.current.stop()
      return
    }
    if (inDesktopApplication()) {
      callbacks.current.onNotice('desktop')
      return
    }
    const Recognition = speechRecognizer()
    if (Recognition === undefined) {
      callbacks.current.onNotice('unsupported')
      return
    }
    const started = startDictation(Recognition, pageLanguage(), {
      onFinal: (text) => { callbacks.current.onText(text.trim()) },
      onInterim: () => {},
      onEnd: (reason) => {
        run.current = undefined
        setListening(false)
        if (reason !== 'done') callbacks.current.onNotice(reason)
      },
    })
    if (started === undefined) return
    run.current = started
    setListening(true)
  }

  return (
    <button
      type="button"
      className={clsx(css.mic, className)}
      aria-label={listening ? stopLabel : startLabel}
      aria-pressed={listening}
      data-listening={listening || undefined}
      data-voice-button
      disabled={disabled}
      onMouseDown={(event) => { event.preventDefault() }}
      onClick={toggle}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </button>
  )
}
