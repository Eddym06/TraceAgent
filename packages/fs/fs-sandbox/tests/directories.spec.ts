/**
 * `makeDir` and `removeDir` on the sandbox backend: read-only mode denies both, workspace-write
 * fences them to the workspace, and danger-full-access leaves them unfenced.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import type { FsTarget } from '@eddym06/traceagent-fs'
import SandboxPolicyService from '@eddym06/traceagent-sandbox-policy'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import type { SandboxMode } from '@eddym06/traceagent-sandbox'
import { SandboxedFileSystem } from '@eddym06/traceagent-fs-sandbox'
import { assertWorkspaceOutsideTemp, outsideTempWorkspaceParent } from '../../../../scripts/snapshot-workspace-parent.ts'

let base: string
let workspace: string
let outside: string
let fs: SandboxedFileSystem
let fiber: Awaited<ReturnType<Context['plugin']>>

async function boot(mode: SandboxMode): Promise<void> {
  const ctx = new Context()
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SandboxPolicyService, { mode, workspaceRoot: workspace })
  fiber = await ctx.plugin(SandboxedFileSystem, { cwd: workspace })
  fs = ctx.fs as SandboxedFileSystem
}

beforeEach(async ({ onTestFinished }) => {
  base = await mkdtemp(join(outsideTempWorkspaceParent(), '.dsh-fssbx-dirs-'))
  onTestFinished(async () => { await rm(base, { recursive: true, force: true }) })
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

describe('directory operations under each sandbox mode', () => {
  it('read-only denies creation and removal', async () => {
    await boot('read-only')
    await mkdir(join(workspace, 'there'))

    await expect(fs.makeDir(await target(join(workspace, 'new')))).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
    await expect(fs.removeDir(await target(join(workspace, 'there')))).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
    expect(existsSync(join(workspace, 'new'))).toBe(false)
    expect(existsSync(join(workspace, 'there'))).toBe(true)
  })

  it('workspace-write allows the workspace and denies a path outside it', async () => {
    await boot('workspace-write')

    expect(await fs.makeDir(await target(join(workspace, 'new', 'deep')))).toBe(true)
    await fs.removeDir(await target(join(workspace, 'new', 'deep')))
    expect(existsSync(join(workspace, 'new', 'deep'))).toBe(false)
    await expect(fs.makeDir(await target(join(outside, 'escape')))).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
    expect(existsSync(join(outside, 'escape'))).toBe(false)
  })

  it('danger-full-access leaves both unfenced', async () => {
    await boot('danger-full-access')

    expect(await fs.makeDir(await target(join(outside, 'free')))).toBe(true)
    await fs.removeDir(await target(join(outside, 'free')))
    expect(existsSync(join(outside, 'free'))).toBe(false)
  })
})
