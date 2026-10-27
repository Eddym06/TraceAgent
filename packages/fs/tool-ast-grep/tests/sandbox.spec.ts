/**
 * `ast_replace` under the real confining filesystem: the deployment default is
 * `workspace-write` rooted at one directory while the session works in another, so
 * the transaction's writes and its rollback must be fenced by the session's own
 * policy, not by the deployment fallback. A preview writes and rolls back too, so it
 * hits the same fence.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import EditValidation from '@eddym06/traceagent-edit-validation'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import { SandboxedFileSystem } from '@eddym06/traceagent-fs-sandbox'
import { ToolCallId } from '@eddym06/traceagent-llm'
import type { SandboxMode } from '@eddym06/traceagent-sandbox'
import SandboxPolicyService, { setSandboxMode } from '@eddym06/traceagent-sandbox-policy'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@eddym06/traceagent-session'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { assertWorkspaceOutsideTemp, outsideTempWorkspaceParent } from '../../../../scripts/snapshot-workspace-parent.ts'
import * as AstGrep from '../src/index.ts'

let base: string
let deployRoot: string
let workspace: string
let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async ({ onTestFinished }) => {
  // Outside the temp areas, which `workspace-write` always grants.
  base = await mkdtemp(join(outsideTempWorkspaceParent(), '.ta-ast-sandbox-'))
  assertWorkspaceOutsideTemp(base)
  deployRoot = join(base, 'server')
  workspace = join(base, 'workspace')
  await mkdir(deployRoot)
  await mkdir(workspace)
  onTestFinished(async () => {
    await fiber.dispose()
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
})

/** Mount the confining filesystem with the deployment default rooted at `deployRoot`. */
async function boot(validation?: Record<string, unknown>): Promise<void> {
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: deployRoot })
  await ctx.plugin(SandboxedFileSystem, { cwd: deployRoot })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety, { root: workspace })
  await ctx.plugin(EditValidation, validation)
  fiber = await ctx.plugin(AstGrep)
}

/** A session working in `cwd`, with an optional standing mode override. */
function session(cwd: string, mode?: SandboxMode): Session {
  const id = SessionId('ta-ast-sandbox')
  const created = Session.create(id, undefined, { version: SESSION_FORMAT_VERSION, id, createdAt: 0, isSeeded: false, cwd })
  if (mode !== undefined) setSandboxMode(created, mode)
  return created
}

let counter = 0

/** Execute one `ast_replace` over `sample.ts` as the given session. */
function replace(active: Session, args: Record<string, unknown> = {}): Promise<Awaited<ReturnType<Context['tools']['execute']>>> {
  return ctx.tools.execute({
    callId: ToolCallId(`ast-sandbox-${++counter}`),
    name: 'ast_replace',
    arguments: { pattern: 'fetch($URL)', rewrite: 'request($URL)', lang: 'typescript', paths: ['sample.ts'], ...args },
    signal: new AbortController().signal,
    agent: { id: active.id, session: active } as never,
  })
}

/** The error text of a failed result. */
function failure(result: Awaited<ReturnType<Context['tools']['execute']>>): string {
  return JSON.stringify(result.content)
}

describe('ast_replace under a confining filesystem', { timeout: 30_000 }, () => {
  for (const mode of ['danger-full-access', 'workspace-write'] as const) {
    it(`applies a rewrite in a workspace outside the deployment root in ${mode}`, async () => {
      await boot()
      const file = join(workspace, 'sample.ts')
      await writeFile(file, 'const result = fetch(url)\n')

      const result = await replace(session(workspace, mode))

      expect(result.isError, failure(result)).toBe(false)
      expect(result.value).toMatchObject({ mode: 'apply', changedFiles: 1, totalRewrites: 1 })
      await expect(readFile(file, 'utf8')).resolves.toBe('const result = request(url)\n')
    })

    it(`previews a rewrite in a workspace outside the deployment root in ${mode}`, async () => {
      await boot()
      const file = join(workspace, 'sample.ts')
      await writeFile(file, 'const result = fetch(url)\n')

      const result = await replace(session(workspace, mode), { preview: true })

      expect(result.isError, failure(result)).toBe(false)
      expect(result.value).toMatchObject({ mode: 'preview', changedFiles: 1, totalRewrites: 1 })
      await expect(readFile(file, 'utf8')).resolves.toBe('const result = fetch(url)\n')
    })

    it(`restores the file through the fenced rollback when a check fails in ${mode}`, async () => {
      await boot({ commands: [{ name: 'reject', argv: [process.execPath, '-e', 'process.exit(1)'] }] })
      const file = join(workspace, 'sample.ts')
      await writeFile(file, 'const result = fetch(url)\n')

      const result = await replace(session(workspace, mode))

      expect(result.isError).toBe(true)
      expect(failure(result)).toContain('validation failed')
      expect(failure(result)).not.toContain('could not restore')
      await expect(readFile(file, 'utf8')).resolves.toBe('const result = fetch(url)\n')
    })
  }

  it('denies the rewrite when the session standing mode is read-only', async () => {
    await boot()
    // Inside the deployment root, where the deployment default would allow the write.
    const file = join(deployRoot, 'sample.ts')
    await writeFile(file, 'const result = fetch(url)\n')

    const result = await replace(session(deployRoot, 'read-only'))

    expect(result.isError).toBe(true)
    expect(failure(result)).toContain('read-only')
    await expect(readFile(file, 'utf8')).resolves.toBe('const result = fetch(url)\n')
  })

  it('still refuses a path outside the session workspace in workspace-write', async () => {
    await boot()
    const outside = join(deployRoot, 'sample.ts')
    await writeFile(outside, 'const result = fetch(url)\n')

    const result = await replace(session(workspace, 'workspace-write'), { paths: [outside] })

    expect(result.isError).toBe(true)
    expect(failure(result)).toContain('outside the workspace')
    await expect(readFile(outside, 'utf8')).resolves.toBe('const result = fetch(url)\n')
  })
})
