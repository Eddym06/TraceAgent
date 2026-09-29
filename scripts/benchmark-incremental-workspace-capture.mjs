import { execFileSync } from 'node:child_process'
import { appendFile, cp, lstat, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { createCheckpointStore } from '../packages/session/workspace-checkpoint-store/src/index.ts'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const files = execFileSync('git', ['ls-files', '-z', '--', 'packages'], { cwd: repoRoot, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
const eligible = []
for (const path of files) {
  if (['.ts', '.tsx', '.js', '.mjs', '.json', '.md', '.css'].includes(extname(path).toLowerCase())) {
    const absolute = join(repoRoot, path)
    try {
      const info = await lstat(absolute)
      if (info.isFile() && info.size <= 1024 * 1024) eligible.push({ path, absolute })
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
}
if (eligible.length < 1_000) throw new Error(`repository has only ${eligible.length} eligible tracked source files; need at least 1,000`)
const selected = eligible.slice(0, 1_000)
const temporary = await mkdtemp(join(tmpdir(), 'traceagent-incremental-capture-'))

async function copiedWorkspace(name) {
  const root = join(temporary, name)
  for (const file of selected) {
    const destination = join(root, file.path)
    await mkdir(dirname(destination), { recursive: true })
    await cp(file.absolute, destination)
  }
  return root
}

async function measuredCapture(store, root, previousManifest) {
  const start = performance.now()
  const manifest = await store.capture({
    roots: [root], branchId: 'benchmark', sessionId: 'benchmark', previousManifest,
  })
  return { manifest, elapsedMs: Number((performance.now() - start).toFixed(2)) }
}

async function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

try {
  const results = []
  for (const caseName of ['unchanged', 'ten-changed']) {
    const root = await copiedWorkspace(caseName)
    const store = await createCheckpointStore({ storePath: join(temporary, `store-${caseName}`) })
    const baseline = await store.capture({ roots: [root], branchId: 'benchmark', sessionId: 'benchmark' })
    let previous = baseline
    const times = []
    for (let repeat = 0; repeat < 3; repeat += 1) {
      if (caseName === 'ten-changed') {
        for (const file of selected.slice(0, 10)) await appendFile(join(root, file.path), `\ntraceagent benchmark edit ${repeat}\n`)
      }
      const incremental = await measuredCapture(store, root, previous)
      times.push(incremental.elapsedMs)
      previous = incremental.manifest
    }
    results.push({
      scenario: caseName, files: selected.length, changedFiles: caseName === 'unchanged' ? 0 : 10,
      incrementalCaptureMs: times, medianMs: await median(times),
    })
  }
  process.stdout.write(`${JSON.stringify({ node: process.version, platform: process.platform, source: '1,000 tracked repository files copied to a temporary workspace', results }, null, 2)}\n`)
} finally {
  await rm(temporary, { recursive: true, force: true })
}
