/**
 * Tests for the sandbox backend's `fs/before-mutate` ordering: a denied policy
 * check emits nothing, an allowed mutation emits exactly one event with the
 * right kind, and a rejected listener still prevents the filesystem change.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import type { FsMutationKind, FsTarget } from '@eddym06/traceagent-fs'
import SandboxPolicyService from '@eddym06/traceagent-sandbox-policy'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import type { SandboxMode } from '@eddym06/traceagent-sandbox'
import { SandboxedFileSystem } from '@eddym06/traceagent-fs-sandbox'
import { assertWorkspaceOutsideTemp, outsideTempWorkspaceParent } from '../../../../scripts/snapshot-workspace-parent.ts'

let base: string
let workspace: string
let outside: string
let ctx: Context
let fs: SandboxedFileSystem
let fiber: Awaited<ReturnType<Context['plugin']>>

async function boot(mode: SandboxMode): Promise<void> {
  ctx = new Context()
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SandboxPolicyService, { mode, workspaceRoot: workspace })
  fiber = await ctx.plugin(SandboxedFileSystem, { cwd: workspace })
  fs = ctx.fs as SandboxedFileSystem
}

beforeEach(async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(outsideTempWorkspaceParent(), '.dsh-fssbx-before-'))
  onTestFinished(async () => { await rm(directory, { recursive: true, force: true }) })
  base = directory
  assertWorkspaceOutsideTemp(base)
  workspace = join(base, 'ws')
  outside = join(base, 'out')
  await mkdir(workspace)
  await mkdir(outside)
})
afterEach(async () => {
  await fiber?.dispose()
})

function target(path: string): Promise<FsTarget> {
  return fs.resolve(path)
}

describe('denied policy checks emit nothing', () => {
  it('read-only denies all four mutations without a capture boundary', async () => {
    await boot('read-only')
    const existing = join(workspace, 'existing.txt')
    await writeFile(existing, 'old')
    const seen: FsMutationKind[] = []
    ctx.on('fs/before-mutate', (_target, kind) => { seen.push(kind) })

    await expect(fs.writeText(await target(join(workspace, 'new.txt')), 'x')).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
    await expect(fs.writeBytes(await target(join(workspace, 'new.bin')), new Uint8Array([1]))).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
    await expect(fs.editText(await target(existing), { oldString: 'old', newString: 'new', replaceAll: false }))
      .rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
    await expect(fs.remove(await target(existing))).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })

    expect(seen).toEqual([])
    expect(await readFile(existing, 'utf8')).toBe('old')
  })

  it('workspace-write denial outside the root emits nothing', async () => {
    await boot('workspace-write')
    const denied = join(outside, 'denied.txt')
    let calls = 0
    ctx.on('fs/before-mutate', () => { calls += 1 })

    await expect(fs.writeText(await target(denied), 'x')).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })

    expect(calls).toBe(0)
    expect(existsSync(denied)).toBe(false)
  })
})

describe('allowed mutations emit once with the right kind', () => {
  it('reports write for text and bytes, edit for an edit, and remove for a removal', async () => {
    await boot('workspace-write')
    const seen: FsMutationKind[] = []
    ctx.on('fs/before-mutate', (_target, kind) => { seen.push(kind) })

    const text = join(workspace, 'text.txt')
    await fs.writeText(await target(text), 'one')
    await fs.writeBytes(await target(join(workspace, 'bytes.bin')), new Uint8Array([1, 2]))
    await fs.editText(await target(text), { oldString: 'one', newString: 'two', replaceAll: false })
    await fs.remove(await target(text))

    expect(seen).toEqual(['write', 'write', 'edit', 'remove'])
    expect(existsSync(text)).toBe(false)
  })

  it('remains fail-closed inside the workspace', async () => {
    await boot('workspace-write')
    const path = join(workspace, 'blocked.txt')
    ctx.on('fs/before-mutate', async () => { throw new Error('journal unavailable') })

    await expect(fs.writeText(await target(path), 'x')).rejects.toThrow(/capture boundary rejected/)
    expect(existsSync(path)).toBe(false)
  })
})
