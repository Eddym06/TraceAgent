/**
 * `node:string_decoder`: the maintained userland copy of Node's decoder
 * (`string_decoder`), which readable-stream already carries. The worker decodes
 * PTY output and HTTP bodies that split multi-byte characters across chunks, so
 * the remainder buffering has to match Node's exactly rather than approximate
 * it over `TextDecoder`.
 *
 * The import binds under a local name rather than re-exporting the specifier: a
 * bare `string_decoder` re-export of a module of the same name reads as a
 * self-reference to the bundler.
 */
import { StringDecoder as NodeStringDecoder } from 'string_decoder'

/** The `node:string_decoder` declarations this module stands in for. */
type NodeFace = Partial<typeof import('node:string_decoder')>

/** Splits a byte stream into strings without dropping a split character. */
export const StringDecoder = NodeStringDecoder

/** CommonJS interop marker: the worker loader hands `default` to default imports (see ../builtins.ts). */
export const __esModule = true

/** CommonJS default export: the members `require('node:string_decoder')` hands a caller. */
export default { StringDecoder } satisfies NodeFace
