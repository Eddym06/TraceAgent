import { cp, mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'

export async function fixture(files: Record<string, string | Buffer>) {
  // The checkpoint store records canonical roots, and `/tmp` IS `/private/tmp`
  // on darwin, so the fixture must start from the canonical spelling.
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'ta-merge-test-')))
  const base = join(parent, 'base')
  const dest = join(parent, 'dest')
  const incoming = join(parent, 'incoming')
  await mkdir(base)
  for (const [path, bytes] of Object.entries(files)) {
    await mkdir(dirname(join(base, path)), { recursive: true })
    await writeFile(join(base, path), bytes)
  }
  await cp(base, dest, { recursive: true })
  await cp(base, incoming, { recursive: true })
  const store = await createCheckpointStore({ storePath: join(parent, 'store') })
  const baseline = await store.capture({ roots: [base], branchId: 'base', sessionId: 'base' })
  return {
    parent, base, dest, incoming, store, baseline,
    async captureHeads() {
      return {
        destManifest: await store.capture({ roots: [dest], branchId: 'dest', sessionId: 'dest' }),
        incomingManifest: await store.capture({ roots: [incoming], branchId: 'incoming', sessionId: 'incoming' }),
      }
    },
    async cleanup() { await rm(parent, { recursive: true, force: true }) },
  }
}
