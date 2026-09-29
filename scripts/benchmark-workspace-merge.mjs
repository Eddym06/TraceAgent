import { cp, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createCheckpointStore } from '../packages/session/workspace-checkpoint-store/src/index.ts'
import { createWorkspaceMerger } from '../packages/session/workspace-merge/src/index.ts'

const parent = await mkdtemp(join(tmpdir(), 'ta-merge-benchmark-'))
try {
  const roots = Object.fromEntries(['base', 'dest', 'incoming'].map(name => [name, join(parent, name)]))
  await mkdir(roots.base)
  for (let index = 0; index < 500; index++) {
    await writeFile(join(roots.base, `file-${String(index).padStart(4, '0')}.txt`), `${'x'.repeat(1023)}\n`)
  }
  await cp(roots.base, roots.dest, { recursive: true })
  await cp(roots.base, roots.incoming, { recursive: true })
  const store = await createCheckpointStore({ storePath: join(parent, 'store') })
  const base = await store.capture({ roots: [roots.base], branchId: 'base', sessionId: 'base' })
  await writeFile(join(roots.dest, 'file-0000.txt'), 'destination edit\n')
  await writeFile(join(roots.incoming, 'file-0001.txt'), 'incoming edit\n')
  const dest = await store.capture({ roots: [roots.dest], branchId: 'dest', sessionId: 'dest' })
  const incoming = await store.capture({ roots: [roots.incoming], branchId: 'incoming', sessionId: 'incoming' })
  const merger = createWorkspaceMerger(store)
  const planningStart = performance.now()
  const plan = await merger.plan({ baseManifestId: base.id, destManifestId: dest.id, incomingManifestId: incoming.id })
  const planningMs = performance.now() - planningStart
  const applicationStart = performance.now()
  const result = await merger.apply({ plan, destPhysicalRoot: roots.dest, branchId: 'dest', sessionId: 'dest' })
  const applicationMs = performance.now() - applicationStart
  process.stdout.write(`${JSON.stringify({ files: 500, planningMs: +planningMs.toFixed(2), applicationMs: +applicationMs.toFixed(2), applied: plan.autoApply.length, conflicts: plan.conflicts.length, resultManifestId: result.resultManifestId }, null, 2)}\n`)
} finally {
  await rm(parent, { recursive: true, force: true })
}
