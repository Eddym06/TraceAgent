/**
 * `node:stream/promises`: the promisified `pipeline`/`finished` pair
 * readable-stream already ships as its `promises` namespace, republished under
 * the subpath Node exposes them from. Nothing is reimplemented here — the
 * semantics, backpressure, and error propagation stay in that maintained copy.
 */
import { promises } from '../stream.ts'

const { finished, pipeline } = promises

/** The `node:stream/promises` declarations this module stands in for. */
type NodeFace = Partial<typeof import('node:stream/promises')>

export { finished, pipeline }

/** CommonJS interop marker: the worker loader hands `default` to default imports (see ../builtins.ts). */
export const __esModule = true

/** CommonJS default export: the members `require('node:stream/promises')` hands a caller. */
export default { finished, pipeline } satisfies NodeFace
