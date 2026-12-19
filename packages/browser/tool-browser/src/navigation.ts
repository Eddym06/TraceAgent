/**
 * How long an action waits for the page to start and commit a navigation before
 * the DOM-quiet wait, so a click that does not navigate costs no extra time.
 * @module @eddym06/traceagent-tool-browser/src/navigation
 */

/** How likely an action is to load another document in the tab's main frame. */
export type NavigationExpectation = 'likely' | 'possible' | 'none'

/** Live view of a tab's main-frame navigation since an action began. */
export interface NavigationWatch {
  /** True once the main frame committed a navigation, including same-document history changes. */
  readonly navigated: () => boolean
  /** True once the main frame sent a document request; undefined when the caller does not track requests. */
  readonly started?: () => boolean
}

/**
 * Longest wait for a navigation request to appear after an action, per expectation.
 * A link or submit button sends its request within milliseconds when it navigates;
 * a script-driven button can take a little longer; other actions do not wait.
 */
export const NAVIGATION_GRACE_MS: Readonly<Record<NavigationExpectation, number>> = { likely: 1500, possible: 300, none: 0 }

/** Longest wait for a navigation whose request was sent to commit. */
export const NAVIGATION_COMMIT_MS = 10_000

const POLL_MS = 25

// Callers check `signal.aborted` before each pause, so the signal is live here.
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms)
    function done(): void { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
    signal.addEventListener('abort', done, { once: true })
  })
}

/**
 * Wait for an action's navigation, if any.
 *
 * Before a document request is seen, the wait lasts {@link NAVIGATION_GRACE_MS}
 * for the expectation and ends as soon as a request or a commit is observed. A
 * navigation that has sent its request is then waited for until it commits, up to
 * {@link NAVIGATION_COMMIT_MS}, whatever the expectation was.
 * @param signal - cancels the wait.
 * @param expectation - how likely the action is to load another document.
 * @param watch - reports whether a navigation started or committed.
 * @returns resolves when the wait is over; it never rejects.
 */
export async function awaitNavigation(signal: AbortSignal, expectation: NavigationExpectation, watch: NavigationWatch): Promise<void> {
  const { navigated } = watch
  const started = watch.started ?? ((): boolean => false)
  const grace = NAVIGATION_GRACE_MS[expectation]
  if (grace > 0 && !navigated() && !started()) {
    const deadline = Date.now() + grace
    while (!navigated() && !started() && Date.now() < deadline && !signal.aborted) await pause(POLL_MS, signal)
  }
  if (started() && !navigated()) {
    const deadline = Date.now() + NAVIGATION_COMMIT_MS
    while (!navigated() && Date.now() < deadline && !signal.aborted) await pause(POLL_MS, signal)
  }
}
