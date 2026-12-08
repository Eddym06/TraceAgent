/**
 * Authored profile patch materialization: the entry array, an include root that
 * names the file holding it, and the two documents a launch must refuse rather
 * than boot with nothing to apply.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { materializeProfilePatch } from '../src/launcher.ts'

const roots: string[] = []

async function rig(): Promise<{ root: string; cwd: string; out: string }> {
  const root = await mkdtemp(join(tmpdir(), 'ta-launcher-'))
  roots.push(root)
  const cwd = join(root, 'cwd')
  const out = join(root, 'out')
  await mkdir(cwd)
  await mkdir(out)
  return { root, cwd, out }
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(async (dir) => { await rm(dir, { recursive: true, force: true }) }))
})

describe('materializeProfilePatch', () => {
  it('rebases a relative plugin name against the authored patch', async () => {
    const { root, cwd, out } = await rig()
    const patch = join(root, 'patch.yml')
    await writeFile(patch, '- insert:\n    - id: alpha\n      name: ./alpha.ts\n')
    const target = materializeProfilePatch(patch, cwd, out, 0)
    expect(target).toBe(join(out, '0-patch.yml'))
    expect(await readFile(target, 'utf8')).toContain('alpha.ts')
  })

  it('follows an include root and rebases against the file that lists the entries', async () => {
    const { root, cwd, out } = await rig()
    await writeFile(join(root, 'entries.yml'), '- insert:\n    - id: beta\n      name: ./beta.ts\n')
    const patch = join(root, 'patch.yml')
    await writeFile(patch, 'entries.yml\n')
    const target = materializeProfilePatch(patch, cwd, out, 1)
    expect(target).toBe(join(out, '1-patch.yml'))
    expect(await readFile(target, 'utf8')).toContain('beta.ts')
  })

  it('refuses an include root that names itself', async () => {
    const { root, cwd, out } = await rig()
    const patch = join(root, 'patch.yml')
    await writeFile(patch, 'patch.yml\n')
    expect(() => materializeProfilePatch(patch, cwd, out, 0)).toThrow(/includes itself/u)
  })

  it('refuses a document that is neither an entry array nor an include path', async () => {
    const { root, cwd, out } = await rig()
    const patch = join(root, 'patch.yml')
    await writeFile(patch, 'insert: []\n')
    expect(() => materializeProfilePatch(patch, cwd, out, 0)).toThrow(/top-level array/u)
  })
})
