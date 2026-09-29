import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(
  '@eddym06/traceagent-session-log-export',
  ['lib/types/index.js'],
  { hostPhase: true },
)
