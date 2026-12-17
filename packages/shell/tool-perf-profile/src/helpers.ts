/**
 * The small programs the profiling script writes to its temporary folder: the Python start-up file
 * that turns on `cProfile`, and the Node and Python programs that read the profiles and print one
 * JSON line with the most expensive functions.
 *
 * Both summary programs take the temporary folder, the number of rows, and the sort column as
 * arguments, read an optional filter from `TA_PERF_FILTER`, and print
 * `{"processes", "wallMs", "sampledMs", "rows"}` where each row is
 * `[name, where, line, calls, selfMs, totalMs]`; `where` is relative to the folder they run in when
 * the file is inside it, and `calls` is `null` for Node.
 * @module @eddym06/traceagent-tool-perf-profile/helpers
 */

/**
 * The `sitecustomize.py` put first on `PYTHONPATH`: every Python process the command starts profiles
 * itself with `cProfile` and writes its profile and its run time to `TA_PERF_DIR` when it exits.
 */
export const PYTHON_SITE = String.raw`import atexit, cProfile, os, time
_ta_dir = os.environ.get('TA_PERF_DIR')
if _ta_dir:
    _ta_start = time.perf_counter()
    _ta_profile = cProfile.Profile()

    def _ta_dump():
        _ta_profile.disable()
        name = os.path.join(_ta_dir, '%d-%d' % (os.getpid(), time.time_ns()))
        try:
            _ta_profile.dump_stats(name + '.prof')
            with open(name + '.time', 'w') as handle:
                handle.write(repr(time.perf_counter() - _ta_start))
        except Exception:
            pass

    atexit.register(_ta_dump)
    _ta_profile.enable()
`

/**
 * Reads every `.cpuprofile` in `<dir>/prof`. Each sample counts for the time until the next one;
 * a function's self time is the samples where it runs its own code, its total time the samples where
 * it is anywhere on the stack, counted once per sample when it recurses.
 */
export const NODE_SUMMARY = String.raw`'use strict'
const fs = require('fs')
const path = require('path')
const { fileURLToPath } = require('url')
const [dir, topArg, sort] = process.argv.slice(2)
const filter = (process.env.TA_PERF_FILTER || '').toLowerCase()
const cwd = process.cwd()
const rows = new Map()
let processes = 0
let wallMs = 0
let sampledMs = 0
function where(url) {
  if (!url.startsWith('file:')) return url
  const file = fileURLToPath(url)
  const rel = path.relative(cwd, file)
  return (rel.startsWith('..') || path.isAbsolute(rel) ? file : rel).split(path.sep).join('/')
}
const prof = path.join(dir, 'prof')
for (const name of fs.readdirSync(prof).sort()) {
  if (!name.endsWith('.cpuprofile')) continue
  let profile
  try { profile = JSON.parse(fs.readFileSync(path.join(prof, name), 'utf8')) } catch { continue }
  processes++
  wallMs += (profile.endTime - profile.startTime) / 1000
  const parent = new Map()
  const byId = new Map()
  for (const node of profile.nodes) {
    byId.set(node.id, node)
    for (const child of node.children || []) parent.set(child, node.id)
  }
  const own = new Map()
  const samples = profile.samples || []
  const deltas = profile.timeDeltas || []
  let at = profile.startTime
  for (let i = 0; i < samples.length; i++) {
    at += deltas[i] || 0
    const next = i + 1 < samples.length ? at + (deltas[i + 1] || 0) : profile.endTime
    own.set(samples[i], (own.get(samples[i]) || 0) + Math.max(0, next - at) / 1000)
  }
  const keyOf = (node) => {
    const frame = node.callFrame
    if (frame.functionName === '(root)' || frame.functionName === '(idle)') return undefined
    const line = frame.url === '' ? 0 : frame.lineNumber + 1
    const key = frame.functionName + '\0' + frame.url + '\0' + line
    if (!rows.has(key)) rows.set(key, [frame.functionName || '(anonymous)', where(frame.url), line, null, 0, 0])
    return key
  }
  for (const [id, ms] of own) {
    const node = byId.get(id)
    if (node === undefined) continue
    const key = keyOf(node)
    if (key === undefined) continue
    sampledMs += ms
    rows.get(key)[4] += ms
    const seen = new Set()
    for (let cursor = node; cursor !== undefined; cursor = byId.get(parent.get(cursor.id))) {
      const up = keyOf(cursor)
      if (up === undefined || seen.has(up)) continue
      seen.add(up)
      rows.get(up)[5] += ms
    }
  }
}
const column = sort === 'total' ? 5 : 4
const shown = [...rows.values()]
  .filter(row => row[4] > 0 || row[5] > 0)
  .filter(row => filter === '' || (row[0] + ' ' + row[1]).toLowerCase().includes(filter))
  .sort((a, b) => b[column] - a[column])
  .slice(0, Number(topArg))
process.stdout.write(JSON.stringify({ processes, wallMs, sampledMs, rows: shown }) + '\n')
`

/** Reads every `.prof` in `<dir>/prof` with `pstats`, leaving out the start-up file's own frames. */
export const PYTHON_SUMMARY = String.raw`import json, os, pstats, sys
base, top, sort = sys.argv[1], int(sys.argv[2]), sys.argv[3]
flt = os.environ.get('TA_PERF_FILTER', '').lower()
cwd = os.getcwd()
own = os.path.normcase(os.path.abspath(os.path.join(base, 'site', 'sitecustomize.py')))
prof = os.path.join(base, 'prof')


def where(name):
    if name == '~':
        return ''
    if name.startswith('<'):
        return name
    full = os.path.abspath(name)
    try:
        rel = os.path.relpath(full, cwd)
    except ValueError:
        rel = '..'
    return (full if rel.startswith('..') else rel).replace(os.sep, '/')


rows = {}
processes = 0
wall = 0.0
sampled = 0.0
for name in sorted(os.listdir(prof)):
    if not name.endswith('.prof'):
        continue
    try:
        stats = pstats.Stats(os.path.join(prof, name))
    except Exception:
        continue
    processes += 1
    try:
        with open(os.path.join(prof, name[:-5] + '.time')) as handle:
            wall += float(handle.read())
    except Exception:
        pass
    for (file, line, func), (_cc, calls, self_s, total_s, _callers) in stats.stats.items():
        if func == "<method 'disable' of '_lsprof.Profiler' objects>":
            continue
        if file != '~' and os.path.normcase(os.path.abspath(file)) == own:
            continue
        key = (file, line, func)
        row = rows.get(key)
        if row is None:
            row = rows[key] = [func, where(file), 0 if file == '~' else line, 0, 0.0, 0.0]
        row[3] += calls
        row[4] += self_s * 1000
        row[5] += total_s * 1000
        sampled += self_s * 1000
column = 5 if sort == 'total' else 4
shown = [row for row in rows.values() if not flt or flt in (row[0] + ' ' + row[1]).lower()]
shown.sort(key=lambda row: row[column], reverse=True)
print(json.dumps({'processes': processes, 'wallMs': wall * 1000, 'sampledMs': sampled, 'rows': shown[:top]}))
`
