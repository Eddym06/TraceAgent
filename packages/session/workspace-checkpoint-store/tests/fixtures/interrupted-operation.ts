import { writeFile } from 'node:fs/promises'
import { createCheckpointStore } from '../../src/store.ts'
import { applyManifest } from '../../src/restore.ts'

const [mode, storePath, root, marker, targetId, expectedId] = process.argv.slice(2)
if (mode === undefined || storePath === undefined || root === undefined || marker === undefined) throw new Error('missing fixture arguments')
const stopped = async () => {
  await writeFile(marker, 'paused')
  await new Promise<void>(() => {})
}
const store = await createCheckpointStore({ storePath }, mode === 'capture'
  ? { afterBlobPersist: stopped }
  : { applyManifest: async (...args) => { const result = await applyManifest(...args); await stopped(); return result } })
if (mode === 'capture') await store.capture({ roots: [root], branchId: 'interrupted', sessionId: 'interrupted' })
else if (targetId !== undefined && expectedId !== undefined) await store.restore(targetId, { expectedManifestId: expectedId })
