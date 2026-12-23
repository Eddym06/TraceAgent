/** Dictation over the browser's Web Speech API, feature-detected so a browser without it degrades to a message. */

/** Minimal recognition result list the API delivers. */
interface RecognitionResultList {
  readonly length: number
  readonly [index: number]: { readonly isFinal: boolean; readonly 0: { readonly transcript: string } }
}

/** The subset of `SpeechRecognition` this module drives. */
export interface Recognizer {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: { readonly resultIndex: number; readonly results: RecognitionResultList }) => void) | null
  onerror: ((event: { readonly error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type RecognizerConstructor = new () => Recognizer

/** What a dictation run reports back. */
export interface DictationHandlers {
  /** A phrase the engine has finalized; the caller inserts it. */
  readonly onFinal: (text: string) => void
  /** The live partial phrase, for display while speaking. */
  readonly onInterim: (text: string) => void
  /** The run ended, from `stop`, silence, or an error. */
  readonly onEnd: (reason: 'done' | 'denied' | 'noMicrophone' | 'failed') => void
}

/** A running dictation. */
export interface Dictation {
  /** Finish the phrase in progress and end the run. */
  readonly stop: () => void
}

/**
 * The recognition constructor of a window, standard or WebKit-prefixed.
 * @param scope - the global to read from; defaults to the page's.
 * @returns the constructor, or undefined when the browser has no speech recognition.
 */
export function speechRecognizer(scope: object = globalThis): RecognizerConstructor | undefined {
  const holder = scope as { SpeechRecognition?: RecognizerConstructor; webkitSpeechRecognition?: RecognizerConstructor }
  return holder.SpeechRecognition ?? holder.webkitSpeechRecognition
}

/**
 * Whether this page runs in the desktop application. Its engine exposes the constructor, but the speech service
 * behind it only answers Google's own browsers, so every run there ends in an error.
 * @returns true inside the desktop application, whose preload marks every document.
 */
export function inDesktopApplication(): boolean {
  return (globalThis as { traceagentDesktop?: unknown }).traceagentDesktop !== undefined
}

/**
 * Start dictating in the page language.
 * @param Recognition - the recognition constructor from {@link speechRecognizer}.
 * @param lang - BCP 47 language tag the engine listens for.
 * @param handlers - result and end callbacks.
 * @returns the running dictation, or undefined when the engine refused to start (for example a run already active).
 */
export function startDictation(Recognition: RecognizerConstructor, lang: string, handlers: DictationHandlers): Dictation | undefined {
  const recognizer = new Recognition()
  recognizer.lang = lang
  recognizer.continuous = true
  recognizer.interimResults = true
  let reason: 'done' | 'denied' | 'noMicrophone' | 'failed' = 'done'
  recognizer.onresult = (event) => {
    let interim = ''
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index]
      if (result === undefined) continue
      if (result.isFinal) handlers.onFinal(result[0].transcript)
      else interim += result[0].transcript
    }
    handlers.onInterim(interim)
  }
  recognizer.onerror = (event) => {
    // `no-speech` and `aborted` are silence or a user stop, not failures worth surfacing.
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') reason = 'denied'
    else if (event.error === 'audio-capture') reason = 'noMicrophone'
    else if (event.error !== 'no-speech' && event.error !== 'aborted') reason = 'failed'
  }
  recognizer.onend = () => { handlers.onEnd(reason) }
  try {
    recognizer.start()
  } catch {
    // start() throws InvalidStateError when this engine instance is already running.
    return undefined
  }
  return { stop: () => { recognizer.stop() } }
}
