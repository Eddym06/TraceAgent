/**
 * Route paths and wire payloads shared verbatim by the host routes and the
 * browser package (`@eddym06/traceagent-client-ui-open-in-app`), published as
 * the `./shared` subpath. Browser-safe: constants and types only.
 */

/** GET route serving the probed application ids. */
export const OPEN_IN_APP_APPS_ROUTE = '/open-in-app/apps'

/** GET prefix serving one PNG bundle icon per application id. */
export const OPEN_IN_APP_ICON_PREFIX = '/open-in-app/icon'

/** POST route launching one application on one workspace directory. */
export const OPEN_IN_APP_OPEN_ROUTE = '/open-in-app/open'

/** POST route reporting whether each of a batch of absolute paths is a file, a directory, or missing. */
export const OPEN_IN_APP_STAT_ROUTE = '/open-in-app/stat'

/** POST route showing one absolute path in the operating system's file manager. */
export const OPEN_IN_APP_REVEAL_ROUTE = '/open-in-app/reveal'

/** Stat-route request body; at most {@link OPEN_IN_APP_STAT_LIMIT} paths. */
export interface OpenInAppStatPayload {
  readonly paths: readonly string[]
}

/** The most paths one stat request may carry. */
export const OPEN_IN_APP_STAT_LIMIT = 64

/** What a path is: `null` when it does not exist or cannot be read. */
export type OpenInAppPathKind = 'file' | 'directory' | null

/** Stat-route response: one entry per requested path. */
export interface OpenInAppStatResult {
  readonly kinds: Readonly<Record<string, OpenInAppPathKind>>
}

/** Reveal-route request body. */
export interface OpenInAppRevealPayload {
  readonly path: string
}

/** Apps-route response: catalog ids probed as installed, in menu order. */
export interface OpenInAppAppsPayload {
  readonly apps: readonly string[]
}

/** Open-route request body. */
export interface OpenInAppOpenPayload {
  readonly app: string
  readonly path: string
}
