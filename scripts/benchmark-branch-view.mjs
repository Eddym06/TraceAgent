import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createBranchViewRegistry } from '../packages/session/workspace-branch-view/src/index.ts'

const parent = await mkdtemp(join(tmpdir(), 'traceagent-branch-view-benchmark-'))
try {
  const logicalRoot = join(parent, 'logical')
  const viewsRoot = join(parent, 'views')
  await mkdir(logicalRoot)
  for (let index = 0; index < 500; index += 1) {
    const directory = join(logicalRoot, `dir-${String(index % 25).padStart(2, '0')}`)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, `file-${String(index).padStart(4, '0')}.txt`), `benchmark ${index}\n`)
  }

  const registry = createBranchViewRegistry({ viewsRoot, store: { restore: async () => ({ conflicts: [] }) } })
  const started = performance.now()
  const first = await registry.create({ branchId: 'session-a', sessionId: 'session-a', logicalRoot })
  const elapsedMs = performance.now() - started
  const second = await registry.create({ branchId: 'session-b', sessionId: 'session-b', logicalRoot })
  await writeFile(join(first.physicalRoot, 'dir-00', 'file-0000.txt'), 'A')
  await writeFile(join(second.physicalRoot, 'dir-00', 'file-0000.txt'), 'B')
  const isolation = {
    branchA: await readFile(join(first.physicalRoot, 'dir-00', 'file-0000.txt'), 'utf8'),
    branchB: await readFile(join(second.physicalRoot, 'dir-00', 'file-0000.txt'), 'utf8'),
    logicalWorkspace: await readFile(join(logicalRoot, 'dir-00', 'file-0000.txt'), 'utf8'),
  }
  if (isolation.branchA !== 'A' || isolation.branchB !== 'B' || isolation.logicalWorkspace !== 'benchmark 0\n') {
    throw new Error(`branch isolation failed: ${JSON.stringify(isolation)}`)
  }
  console.log(JSON.stringify({ node: process.version, filesPerWorkspace: 500, createMs: Number(elapsedMs.toFixed(2)), isolation }, null, 2))
} finally {
  await rm(parent, { recursive: true, force: true })
}
