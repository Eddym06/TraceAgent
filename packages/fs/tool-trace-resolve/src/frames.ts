/**
 * Stack frame parsing: the frames of a Node, browser, Python, or test-runner stack trace, with the
 * file, line, and column each one names.
 * @module @eddym06/traceagent-tool-trace-resolve/frames
 */

/** One frame of a stack trace. */
export interface Frame {
  /** The trace line, trimmed. */
  readonly raw: string
  /** The function the frame names, when it names one. */
  readonly fn?: string
  /** The file as the trace wrote it, with any `file://` scheme, bundler prefix, query, or hash removed. */
  readonly file: string
  /** 1-based line. */
  readonly line: number
  /** 1-based column, when the trace gives one. */
  readonly column?: number
}

const V8_CALL = /^at\s+(?:(.+?)\s+)?\((.+?):(\d+)(?::(\d+))?\)$/
const V8_BARE = /^at\s+(.+?):(\d+)(?::(\d+))?$/
const GECKO = /^([^@\s]*)@(.+?):(\d+)(?::(\d+))?$/
const PYTHON = /^File "(.+)", line (\d+)(?:, in (.+))?$/
const LOCATION = /^(?:[❯›>]\s*)?([^\s()]+\.[A-Za-z]\w*):(\d+)(?::(\d+))?$/

/**
 * Strip what a trace adds around a path: a `file://` scheme, a bundler prefix, a URL's origin, a query, a hash.
 * @param file - the path as the trace wrote it.
 * @returns the path to look for.
 */
export function cleanPath(file: string): string {
  let path = file.trim()
  if (path.startsWith('file://')) {
    path = decodeURIComponent(path.slice('file://'.length))
    if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1)
  }
  path = path.replace(/^webpack:\/\/[^/]*\//, '').replace(/^(?:webpack-internal|rollup|vite):\/\/\/?/, '')
  const url = /^https?:\/\/[^/]+(\/[^?#]*)/.exec(path)
  if (url !== null) path = (url[1] as string).slice(1)
  return path.replace(/[?#].*$/, '').replaceAll('\\', '/')
}

function frame(raw: string, file: string, line: string, column: string | undefined, fn: string | undefined): Frame {
  const result: { -readonly [K in keyof Frame]: Frame[K] } = { raw, file: cleanPath(file), line: Number(line) }
  if (column !== undefined) result.column = Number(column)
  const name = fn?.replace(/^async\s+/, '').trim()
  if (name !== undefined && name !== '' && name !== '<anonymous>') result.fn = name
  return result
}

/**
 * Read the frames of a stack trace. Lines that name no file and line (the message, `at native`, a
 * `^^^` marker) are skipped.
 * @param trace - the trace text.
 * @returns the frames, outermost last, in the order the trace lists them.
 */
export function parseFrames(trace: string): Frame[] {
  const frames: Frame[] = []
  for (const line of trace.split(/\r?\n/)) {
    const raw = line.trim()
    let match = V8_CALL.exec(raw)
    if (match !== null) {
      frames.push(frame(raw, match[2] as string, match[3] as string, match[4], match[1]))
      continue
    }
    match = V8_BARE.exec(raw)
    if (match !== null) {
      frames.push(frame(raw, match[1] as string, match[2] as string, match[3], undefined))
      continue
    }
    match = PYTHON.exec(raw)
    if (match !== null) {
      frames.push(frame(raw, match[1] as string, match[2] as string, undefined, match[3]))
      continue
    }
    match = GECKO.exec(raw)
    if (match !== null) {
      frames.push(frame(raw, match[2] as string, match[3] as string, match[4], match[1]))
      continue
    }
    match = LOCATION.exec(raw)
    if (match !== null) frames.push(frame(raw, match[1] as string, match[2] as string, match[3], undefined))
  }
  return frames
}

/**
 * Whether a frame is in a dependency or the runtime rather than in the project's own code.
 * @param file - the cleaned path.
 * @returns true for `node_modules`, `node:` and internal modules, Python's standard library and site-packages.
 */
export function isLibraryFrame(file: string): boolean {
  return /(?:^|\/)node_modules\//.test(file)
    || /^(?:node:|internal\/|<frozen |<string>|<anonymous>)/.test(file)
    || /(?:^|\/)(?:site-packages|dist-packages)\//.test(file)
    || /(?:^|\/)lib\/python\d+(?:\.\d+)?\//.test(file)
}
