/**
 * `multi_file_edit` and `checkpoint_restore` under the real confining filesystem: the
 * deployment default is `workspace-write` rooted at one directory while the session
 * works in another, so every write must be fenced by the session's own policy, not by
 * the deployment fallback.
 */

import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
import { taHomePath } from '@eddym06/traceagent-home-paths'
import { autoCheckpoint } from '../src/checkpoint.ts'
import * as MultiFileEdit from '../src/index.ts'

let base: string
let deployRoot: string
let workspace: string
let home: string
let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async ({ onTestFinished }) => {
  // Outside the temp areas, which `workspace-write` always grants.
  base = await mkdtemp(join(outsideTempWorkspaceParent(), '.ta-mfe-sandbox-'))
  assertWorkspaceOutsideTemp(base)
  home = await mkdtemp(join(tmpdir(), 'ta-mfe-home-'))
  vi.stubEnv('TA_HOME', home)
  deployRoot = join(base, 'server')
  workspace = join(base, 'workspace')
  await mkdir(deployRoot)
  await mkdir(workspace)
  onTestFinished(async () => {
    await fiber.dispose()
    vi.unstubAllEnvs()
    await Promise.all([base, home].map(path => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
  })
})

/** Mount the confining filesystem with the deployment default rooted at `deployRoot`. */
async function boot(): Promise<void> {
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: deployRoot })
  await ctx.plugin(SandboxedFileSystem, { cwd: deployRoot })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety, { root: workspace })
  await ctx.plugin(EditValidation)
  fiber = await ctx.plugin(MultiFileEdit)
}

/** A session working in `cwd`, with an optional standing mode override. */
function session(cwd: string, mode?: SandboxMode): Session {
  const id = SessionId('ta-mfe-sandbox')
  const created = Session.create(id, undefined, { version: SESSION_FORMAT_VERSION, id, createdAt: 0, isSeeded: false, cwd })
  if (mode !== undefined) setSandboxMode(created, mode)
  return created
}

let counter = 0

/** Execute one tool as the given session. */
function run(active: Session, name: string, args: Record<string, unknown>): Promise<Awaited<ReturnType<Context['tools']['execute']>>> {
  return ctx.tools.execute({
    callId: ToolCallId(`mfe-sandbox-${++counter}`),
    name,
    arguments: args,
    signal: new AbortController().signal,
    agent: { id: active.id, session: active } as never,
  })
}

/** Save the named files as the harness does before an edit, in the session's own store. */
async function save(active: Session, files: string[]): Promise<void> {
  const exec = {
    callId: ToolCallId('mfe-save'),
    name: 'multi_file_edit',
    arguments: { edits: files.map(file_path => ({ file_path })) },
    signal: new AbortController().signal,
    agent: { id: active.id, session: active },
  } as never
  await autoCheckpoint(ctx, exec, { dir: taHomePath('checkpoints', String(active.id)) })
}

/** The error text of a failed result. */
function failure(result: Awaited<ReturnType<Context['tools']['execute']>>): string {
  return JSON.stringify(result.content)
}

describe('multi_file_edit under a confining filesystem', () => {
  for (const mode of ['danger-full-access', 'workspace-write'] as const) {
    it(`edits a workspace outside the deployment root in ${mode}`, async () => {
      await boot()
      const first = join(workspace, 'first.ts')
      const second = join(workspace, 'second.ts')
      await writeFile(first, 'const value = 1\n')
      await writeFile(second, 'const value = 1\n')

      const result = await run(session(workspace, mode), 'multi_file_edit', {
        edits: [
          { file_path: 'first.ts', old_string: 'value = 1', new_string: 'value = 2' },
          { file_path: 'second.ts', old_string: 'value = 1', new_string: 'value = 3' },
        ],
      })

      expect(result.isError, failure(result)).toBe(false)
      await expect(readFile(first, 'utf8')).resolves.toBe('const value = 2\n')
      await expect(readFile(second, 'utf8')).resolves.toBe('const value = 3\n')
    })

    it(`previews and rolls back a workspace outside the deployment root in ${mode}`, async () => {
      await boot()
      const file = join(workspace, 'preview.ts')
      await writeFile(file, 'const value = 1\n')

      const result = await run(session(workspace, mode), 'multi_file_edit', {
        edits: [{ file_path: 'preview.ts', old_string: 'value = 1', new_string: 'value = 2' }],
        preview: true,
      })

      expect(result.isError, failure(result)).toBe(false)
      await expect(readFile(file, 'utf8')).resolves.toBe('const value = 1\n')
    })

    it(`restores the first file when a later edit fails in ${mode}`, async () => {
      await boot()
      const first = join(workspace, 'first.ts')
      const second = join(workspace, 'second.ts')
      await writeFile(first, 'const value = 1\n')
      await writeFile(second, 'const other = 1\n')

      const result = await run(session(workspace, mode), 'multi_file_edit', {
        edits: [
          { file_path: 'first.ts', old_string: 'value = 1', new_string: 'value = 2' },
          { file_path: 'second.ts', old_string: 'missing', new_string: 'value = 2' },
        ],
      })

      expect(result.isError).toBe(true)
      expect(failure(result)).not.toContain('could not restore')
      expect(failure(result)).not.toContain('denied')
      await expect(readFile(first, 'utf8')).resolves.toBe('const value = 1\n')
    })
  }

  it('still refuses a path outside the session workspace in workspace-write', async () => {
    await boot()
    const outside = join(deployRoot, 'outside.ts')
    await writeFile(outside, 'const value = 1\n')

    const result = await run(session(workspace, 'workspace-write'), 'multi_file_edit', {
      edits: [{ file_path: outside, old_string: 'value = 1', new_string: 'value = 2' }],
    })

    expect(result.isError).toBe(true)
    expect(failure(result)).toContain('outside the workspace')
    await expect(readFile(outside, 'utf8')).resolves.toBe('const value = 1\n')
  })

  it('denies the write when the session standing mode is read-only', async () => {
    await boot()
    // Inside the deployment root, where the deployment default would allow the write.
    const inside = join(deployRoot, 'inside.ts')
    await writeFile(inside, 'const value = 1\n')

    const result = await run(session(deployRoot, 'read-only'), 'multi_file_edit', {
      edits: [{ file_path: 'inside.ts', old_string: 'value = 1', new_string: 'value = 2' }],
    })

    expect(result.isError).toBe(true)
    expect(failure(result)).toContain('read-only')
    await expect(readFile(inside, 'utf8')).resolves.toBe('const value = 1\n')
  })
})

describe('checkpoint_restore under a confining filesystem', () => {
  for (const mode of ['danger-full-access', 'workspace-write'] as const) {
    it(`restores edited files and removes created ones outside the deployment root in ${mode}`, async () => {
      await boot()
      const active = session(workspace, mode)
      const kept = join(workspace, 'kept.txt')
      const created = join(workspace, 'created.txt')
      await writeFile(kept, 'one\n')

      await save(active, ['kept.txt', 'created.txt'])
      await writeFile(kept, 'two\n')
      await writeFile(created, 'new\n')

      const restored = await run(active, 'checkpoint_restore', { id: 'cp-1' })

      expect(restored.isError, failure(restored)).toBe(false)
      await expect(readFile(kept, 'utf8')).resolves.toBe('one\n')
      await expect(stat(created)).rejects.toMatchObject({ code: 'ENOENT' })
    })
  }

  it('denies the restore when the session standing mode is read-only', async () => {
    await boot()
    const active = session(deployRoot, 'read-only')
    const file = join(deployRoot, 'kept.txt')
    await writeFile(file, 'one\n')
    await save(active, ['kept.txt'])
    await writeFile(file, 'two\n')

    const restored = await run(active, 'checkpoint_restore', { id: 'cp-1' })

    expect(restored.isError).toBe(true)
    await expect(readFile(file, 'utf8')).resolves.toBe('two\n')
  })
})

describe('patch under a confining filesystem', () => {
  it('writes a workspace outside the deployment root under the session policy', async () => {
    await boot()
    const file = join(workspace, 'a.ts')
    await writeFile(file, 'const value = 1\n')
    const result = await run(session(workspace, 'workspace-write'), 'patch', {
      operations: [
        { op: 'replace', file_path: 'a.ts', old_string: 'value = 1', new_string: 'value = 2' },
        { op: 'create', file_path: 'b.ts', content: 'export {}\n' },
      ],
    })
    expect(result.isError, failure(result)).toBe(false)
    await expect(readFile(file, 'utf8')).resolves.toBe('const value = 2\n')
    await expect(readFile(join(workspace, 'b.ts'), 'utf8')).resolves.toBe('export {}\n')
  })
})
