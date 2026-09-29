import type { TurnBoundaryProjection } from './types.ts'
import type {} from '@eddym06/traceagent-session-projection'

declare module '@eddym06/traceagent-session-projection/types' {
  interface SessionProjectionStateMap {
    /** The agent session's open/last turn and step boundary facts (whole value). */
    turnBoundary: TurnBoundaryProjection
  }
}

export {}
