import { mkdtemp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createCheckpointStore } from '../packages/session/workspace-checkpoint-store/src/index.ts'

const fileCount = Number(process.argv[2] ?? 50_000)
if (!Number.isSafeInteger(fileCount) || fileCount < 50_000 || fileCount > 100_000) {
  throw new Error('file count must be between 50,000 and 100,000')
}

async function directoryBytes(path) {
  let bytes = 0
  async function visit(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const child = join(current, entry.name)
      if (entry.isDirectory()) await visit(child)
      else if (entry.isFile()) bytes += (await stat(child)).size
    }
  }
  await visit(path)
  return bytes
}

const temporaryRoot = await mkdtemp(join(tmpdir(), 'traceagent-node-modules-benchmark-'))
try {
  const workspace = join(temporaryRoot, 'workspace')
  const nodeModules = join(workspace, 'node_modules')
  const storePath = join(temporaryRoot, 'store')
  await mkdir(workspace)
  await mkdir(nodeModules)
  for (let index = 0; index < fileCount; index += 1) {
    const packageDirectory = join(nodeModules, `pkg-${String(Math.floor(index / 500)).padStart(3, '0')}`)
    await mkdir(packageDirectory, { recursive: true })
    await writeFile(join(packageDirectory, `file-${String(index).padStart(6, '0')}.js`), `// synthetic dependency ${index}\nexport const value = ${index};\n`)
  }
  const store = await createCheckpointStore({ storePath })
  const timeCapture = async captureNodeModules => {
    const startedAt = performance.now()
    const manifest = await store.capture({ roots: [workspace], branchId: 'benchmark', sessionId: 'benchmark', captureNodeModules })
    return { manifest, elapsedMs: Number((performance.now() - startedAt).toFixed(2)) }
  }
  const excluded = await timeCapture(false)
  const included = await timeCapture(true)
  const includedAgain = await timeCapture(true)
  process.stdout.write(`${JSON.stringify({
    node: process.version,
    platform: process.platform,
    files: fileCount,
    logicalBytes: await directoryBytes(nodeModules),
    defaultExcluded: { elapsedMs: excluded.elapsedMs, entries: excluded.manifest.roots[0].entries.length },
    included: { elapsedMs: included.elapsedMs, entries: included.manifest.roots[0].entries.length },
    includedUnchanged: { elapsedMs: includedAgain.elapsedMs, entries: includedAgain.manifest.roots[0].entries.length },
    storeBytesAfterThreeCaptures: await directoryBytes(storePath),
  }, null, 2)}\n`)
} finally {
  await rm(temporaryRoot, { recursive: true, force: true })
}
