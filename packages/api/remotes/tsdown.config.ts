import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(
  '@eddym06/traceagent-api-remotes',
  ['lib/types/index.js'],
  { hostPhase: true },
)
