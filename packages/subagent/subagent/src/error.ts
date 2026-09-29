/**
 * Typed failures shared by subagent service and provider operations.
 *
 * @module @eddym06/traceagent-subagent
 */

import { HarnessError } from '@eddym06/traceagent-llm'

/** Typed failure for the subagent seam. */
export class SubagentError extends HarnessError {
  constructor(message: string, code: string, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'SubagentError'
  }
}
