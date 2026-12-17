/**
 * The small programs that keep a `probe` interpreter alive. Each reads one JSON request per line on
 * stdin (`{ id, mark, code, ts }`), runs the code in a scope that persists between requests, and
 * answers with the request's mark: once on stderr after the code's own output, then on stdout followed
 * by `{ id, value?, error? }` as JSON. The mark tells the caller where this call's output ends.
 * @module @eddym06/traceagent-tool-probe/drivers
 */

/**
 * Node driver, run with `node -e`. Code runs as a script in the main context, so a top-level `var`,
 * `let`, `const`, `function`, or `class` stays for later calls; code with a top-level `await` runs
 * inside an async function, whose declarations stay local, and returns its value when it is one
 * expression. TypeScript is stripped of its types first.
 */
export const NODE_DRIVER = String.raw`
const vm = require('node:vm'), util = require('node:util'), readline = require('node:readline')
const Module = require('node:module'), path = require('node:path')
globalThis.require = Module.createRequire(path.join(process.cwd(), '__probe__.js'))
const loader = vm.constants && vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER
const options = loader === undefined ? { filename: 'probe' } : { filename: 'probe', importModuleDynamically: loader }
const report = (label) => (error) => { process.stderr.write(label + ': ' + (error instanceof Error ? error.stack : util.inspect(error)) + '\n') }
process.on('uncaughtException', report('Uncaught exception'))
process.on('unhandledRejection', report('Unhandled rejection'))
const flush = (stream, text) => new Promise(done => { stream.write(text, done) })
async function run(request) {
  const answer = { id: request.id }
  try {
    let code = request.code
    if (request.ts) {
      if (typeof Module.stripTypeScriptTypes !== 'function') throw new Error('TypeScript needs Node 22.13 or later in this process.')
      code = Module.stripTypeScriptTypes(code, { mode: 'transform' })
    }
    let script
    try {
      script = new vm.Script(code, options)
    } catch (error) {
      if (!(error instanceof SyntaxError) || !/\bawait\b/.test(code)) throw error
      for (const wrapped of ['(async () => (\n' + code + '\n))()', '(async () => {\n' + code + '\n})()']) {
        try {
          script = new vm.Script(wrapped, options)
          break
        } catch {}
      }
      if (script === undefined) throw error
    }
    let value = script.runInThisContext()
    if (value !== null && typeof value === 'object' && typeof value.then === 'function') value = await value
    if (value !== undefined) answer.value = util.inspect(value, { depth: 4, breakLength: 120 })
  } catch (error) {
    if (error instanceof Error) {
      const lines = String(error.stack).split('\n')
      const own = lines.findIndex(line => /\(node:vm:|\[eval\]/.test(line))
      answer.error = (own < 0 ? lines : lines.slice(0, own)).join('\n')
    } else {
      answer.error = 'Thrown: ' + util.inspect(error)
    }
  }
  await flush(process.stdout, '')
  await flush(process.stderr, request.mark + '\n')
  await flush(process.stdout, request.mark + JSON.stringify(answer) + '\n')
}
let queue = Promise.resolve()
readline.createInterface({ input: process.stdin }).on('line', line => { const request = JSON.parse(line); queue = queue.then(() => run(request)) })
`

/**
 * Python driver, run with `python -u -c`. Code runs in one globals dictionary; when the last statement
 * is an expression its `repr` is the value, as in the interactive interpreter. Top-level `await` runs on
 * one event loop kept for the process. `input()` reads an empty stdin, so it cannot eat the next request, and
 * lines end in `\n` on every platform, so the end mark is found on Windows too.
 */
export const PYTHON_DRIVER = String.raw`
import ast, asyncio, inspect, io, json, linecache, sys, traceback
_ta_globals = {'__name__': '__main__', '__builtins__': __builtins__}
sys.stdout.reconfigure(newline='\n')
sys.stderr.reconfigure(newline='\n')
_ta_out, _ta_err, _ta_in = sys.stdout, sys.stderr, sys.stdin
sys.stdin = io.StringIO('')
_ta_loop = None
def _ta_eval(node, name, mode):
    global _ta_loop
    result = eval(compile(node, name, mode, flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT), _ta_globals)
    if inspect.iscoroutine(result):
        if _ta_loop is None:
            _ta_loop = asyncio.new_event_loop()
        result = _ta_loop.run_until_complete(result)
    return result
def _ta_run(code, name):
    linecache.cache[name] = (len(code), None, code.splitlines(True), name)
    tree = ast.parse(code, name, 'exec')
    last = None
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        last = ast.Expression(tree.body.pop().value)
    _ta_eval(tree, name, 'exec')
    if last is not None:
        value = _ta_eval(last, name, 'eval')
        if value is not None:
            return repr(value)
    return None
for _ta_line in _ta_in:
    _ta_request = json.loads(_ta_line)
    _ta_answer = {'id': _ta_request['id']}
    try:
        _ta_value = _ta_run(_ta_request['code'], '<probe-%d>' % _ta_request['id'])
        if _ta_value is not None:
            _ta_answer['value'] = _ta_value
    except SystemExit:
        raise
    except BaseException as error:
        tb = error.__traceback__
        while tb is not None and not tb.tb_frame.f_code.co_filename.startswith('<probe-'):
            tb = tb.tb_next
        _ta_answer['error'] = ''.join(traceback.format_exception(type(error), error, tb)).rstrip()
    sys.stdout.flush()
    _ta_err.flush()
    _ta_err.write(_ta_request['mark'] + '\n')
    _ta_err.flush()
    _ta_out.write(_ta_request['mark'] + json.dumps(_ta_answer) + '\n')
    _ta_out.flush()
`
