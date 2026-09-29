import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createCheckpointStore } from '../packages/session/workspace-checkpoint-store/src/index.ts'

const profiles = [100, 1_000, 3_000]
const bytesPerFile = 16 * 1024
const results = []

for (const files of profiles) {
  const parent = await mkdtemp(join(tmpdir(), 'traceagent-turn-checkpoint-benchmark-'))
  try {
    const workspace = join(parent, 'workspace')
    await mkdir(workspace)
    for (let index = 0; index < files; index += 1) {
      const directory = join(workspace, `group-${String(Math.floor(index / 100)).padStart(3, '0')}`)
      await mkdir(directory, { recursive: true })
      const content = Buffer.alloc(bytesPerFile, index % 251)
      content.writeUInt32LE(index, 0)
      await writeFile(join(directory, `file-${String(index).padStart(6, '0')}.bin`), content)
    }
    const store = await createCheckpointStore({ storePath: join(parent, 'checkpoints') })
    const timings = []
    for (const round of ['cold', 'unchanged']) {
      const started = performance.now()
      const turn = await store.beginTurnCapture({ roots: [workspace], branchId: 'benchmark', sessionId: 'benchmark' })
      timings.push({ round, beginTurnMs: Number((performance.now() - started).toFixed(2)), manifestId: turn.manifest.id })
      turn.assertHealthy()
      await turn.release()
    }
    const result = { files, bytesPerFile, coldMs: timings[0].beginTurnMs, unchangedMs: timings[1].beginTurnMs }
    results.push(result)
    console.log(JSON.stringify(result))
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
}

console.log(JSON.stringify({ node: process.version, profiles: results, mediumUnder500ms: results[1].unchangedMs < 500 }, null, 2))
