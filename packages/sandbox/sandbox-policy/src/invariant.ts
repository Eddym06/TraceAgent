/** Package-owned session-event invariants for sandbox policy. @module @eddym06/traceagent-sandbox-policy/invariant */

import { isAbsolute } from 'node:path'
import type { Context } from '@eddym06/cordis'
import type { Session, SessionEvent } from '@eddym06/traceagent-session'
import type { InvariantFailure, InvariantInstaller } from '@eddym06/traceagent-invariants'
import { SANDBOX_MODES } from './session-mode.ts'

const PACKAGE_NAME = '@eddym06/traceagent-sandbox-policy'

/** Cordis companion plugin name. */
export const name = 'sandbox-policy-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/* jscpd:ignore-start -- package companions share replay and dispatch plumbing */
/** Validate the package-owned event fields and ignore unrelated events. */
function validateEvent(event: SessionEvent, fail: InvariantFailure): void {
  if (event.type === 'sandbox/mode' && !SANDBOX_MODES.includes(event.data.mode)) {
    fail(`sandbox/mode carries unknown mode ${JSON.stringify(event.data.mode)}`)
  }
  if (event.type === 'sandbox/read-grants') {
    const { directories } = event.data
    if (new Set(directories).size !== directories.length) {
      fail('sandbox/read-grants carries duplicate directories')
    }
    const relative = directories.find(directory => !isAbsolute(directory))
    if (relative !== undefined) {
      fail(`sandbox/read-grants carries relative directory ${JSON.stringify(relative)}`)
    }
  }
}

/** Install validation for loaded and newly appended sandbox modes. */
const install: InvariantInstaller = Object.assign((ctx: Context, fail: InvariantFailure) => {
  for (const session of ctx.sessions.list()) {
    // The loaded history is validated here as it always has been; the
    // deprecation note keeps such readers unmigrated until a projection carries
    // the same facts. This is the package's only synchronous history read.
    // oxlint-disable-next-line typescript/no-deprecated -- loaded-history validation; see the note
    for (const event of session.snapshotEvents()) validateEvent(event, fail)
  }
  ctx.on('internal/dispatch', (_mode, eventName, args) => {
    if (eventName !== 'session/event') return
    const event = (args as [Session, SessionEvent])[1]
    validateEvent(event, fail)
  }, { global: true })
}, { inject: ['sessions'] })
/* jscpd:ignore-end */

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
