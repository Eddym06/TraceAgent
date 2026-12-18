/**
 * `playwright-core` stub. The agentic browser tool drives a real Chromium
 * process over CDP, and a browser worker can start no process. Playwright's
 * entry also pulls in `tls`, `http2` and the rest of Node's network stack,
 * which the worker does not have. Importing the tool plugin still works, so a
 * composition that lists it boots, and the loud failure comes when a browser
 * session starts.
 */

/**
 * Refuse a browser launch.
 * @param member - the launcher method that was called.
 * @returns never; it always throws.
 */
function refuse(member: string): never {
  throw new Error(`playwright-core: chromium.${member} cannot run in the browser worker, because it starts a browser process`)
}

/** The Chromium launcher the browser tool reads; every launch refuses. */
export const chromium = {
  name: (): string => 'chromium',
  launch: (): never => refuse('launch'),
  launchPersistentContext: (): never => refuse('launchPersistentContext'),
  connect: (): never => refuse('connect'),
  connectOverCDP: (): never => refuse('connectOverCDP'),
  executablePath: (): string => '',
}

/** CommonJS interop marker: the worker loader hands `default` to default imports (see ../builtins.ts). */
export const __esModule = true

/** CommonJS default export: the members `require()` hands a caller of this module. */
export default { chromium }
