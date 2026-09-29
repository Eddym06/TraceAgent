import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(
  '@eddym06/traceagent-api-workspace-files',
  ['lib/types/index.js'],
  { hostPhase: true },
)
