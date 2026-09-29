import { clientBundle } from '../tsdown.client.ts'

export default clientBundle(
  '@eddym06/traceagent-client-modules',
  ['lib/types/index.js', 'lib/types/invariant.js'],
)
