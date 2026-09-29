import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createCheckpointStore } from '../packages/session/workspace-checkpoint-store/src/index.ts'

const sourceRoot = resolve(process.argv[2] ?? 'packages')
const fileLimit = Number(process.argv[3] ?? 1_000)
if (!Number.isSafeInteger(fileLimit) || fileLimit < 1) throw new Error('file count must be a positive integer')

async function listFiles(directory) {
  const files = []
  async function visit(current) {
    const children = (await readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))
    for (const child of children) {
      if (child.name === '.git' || child.name === '.hg' || child.name === '.svn' || child.name === 'node_modules' || child.name === 'lib' || child.name === 'dist') continue
      const path = join(current, child.name)
      if (child.isDirectory()) await visit(path)
      else if (child.isFile()) files.push(path)
    }
  }
  await visit(directory)
  return files.sort((a, b) => a.localeCompare(b, 'en')).slice(0, fileLimit)
}

async function treeBytes(directory) {
  let bytes = 0
  async function visit(current) {
    for (const child of await readdir(current, { withFileTypes: true })) {
      const path = join(current, child.name)
      if (child.isDirectory()) await visit(path)
      else if (child.isFile()) bytes += (await stat(path)).size
    }
  }
  await visit(directory)
  return bytes
}

const sourceFiles = await listFiles(sourceRoot)
if (sourceFiles.length < fileLimit) throw new Error(`source has ${sourceFiles.length} files; ${fileLimit} requested`)
const temporaryRoot = await mkdtemp(join(tmpdir(), 'traceagent-checkpoint-benchmark-'))
try {
  const workspace = join(temporaryRoot, 'workspace')
  const storePath = join(temporaryRoot, 'store')
  await mkdir(workspace)
  for (const source of sourceFiles) {
    const destination = join(workspace, relative(sourceRoot, source))
    await mkdir(dirname(destination), { recursive: true })
    await copyFile(source, destination)
  }
  const store = await createCheckpointStore({ storePath })
  const captureTimes = []
  let first
  for (let repeat = 0; repeat < 3; repeat += 1) {
    const start = performance.now()
    const manifest = await store.capture({ roots: [workspace], branchId: 'benchmark', sessionId: 'benchmark' })
    captureTimes.push(performance.now() - start)
    first ??= manifest
  }
  const bytesAfterThreeUnchangedCaptures = await treeBytes(storePath)
  const probe = join(workspace, relative(sourceRoot, sourceFiles[0]))
  await writeFile(probe, `${await readFile(probe, 'utf8')}\n// benchmark-only mutation\n`)
  const expected = await store.capture({ roots: [workspace], branchId: 'benchmark', sessionId: 'benchmark' })
  const restoreStart = performance.now()
  const restored = await store.restore(first.id, { expectedManifestId: expected.id })
  const restoreMs = performance.now() - restoreStart
  console.log(JSON.stringify({
    node: process.version,
    platform: process.platform,
    files: sourceFiles.length,
    logicalBytes: await treeBytes(workspace),
    captureMs: captureTimes.map(value => Number(value.toFixed(2))),
    captureMeanMs: Number((captureTimes.reduce((sum, value) => sum + value, 0) / captureTimes.length).toFixed(2)),
    restoreMs: Number(restoreMs.toFixed(2)),
    restoreConflicts: restored.conflicts.length,
    bytesAfterThreeUnchangedCaptures,
  }, null, 2))
} finally {
  await rm(temporaryRoot, { recursive: true, force: true })
}
