import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import EditValidation from '@eddym06/traceagent-edit-validation'
import * as MultiFileEdit from '../src/index.ts'
import { ToolCallId } from '@eddym06/traceagent-llm'

const roots: string[] = []

afterEach(async () => {
  // Windows can hold a directory briefly after a spawned process used it as its cwd.
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

async function tempRoot(prefix: string): Promise<string> {
  // Windows may report the temp dir by its 8.3 short name; the tool reports canonical paths.
  const root = await realpath(await mkdtemp(join(tmpdir(), prefix)))
  roots.push(root)
  return root
}

/** Mount the real filesystem, subprocess, transaction, and prompt stack over one workspace. */
async function setup(root: string, validation?: Record<string, unknown>): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety)
  await ctx.plugin(EditValidation, validation)
  await ctx.plugin(MultiFileEdit)
  return ctx
}

function run(ctx: Context, arguments_: unknown): Promise<Awaited<ReturnType<Context['tools']['execute']>>> {
  return ctx.tools.execute({
    callId: ToolCallId('multi-file-edit'),
    name: 'multi_file_edit',
    arguments: arguments_,
    signal: new AbortController().signal,
  })
}

describe('multi_file_edit', () => {
  it('applies explicit replacements atomically', async () => {
    const root = await tempRoot('ta-multi-file-edit-')
    const first = join(root, 'first.ts')
    const second = join(root, 'second.ts')
    await writeFile(first, 'const value = 1\n')
    await writeFile(second, 'const value = 1\n')
    const ctx = await setup(root)

    const result = await run(ctx, {
      edits: [
        { file_path: 'first.ts', old_string: 'value = 1', new_string: 'value = 2' },
        { file_path: 'second.ts', old_string: 'value = 1\n', new_string: 'value = 2\nconst extra = 3\n' },
      ],
    })

    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({
      mode: 'apply',
      atomic: true,
      changedFiles: 2,
      // The backend's display path is absolute, matching the other fs tools.
      files: [
        { path: first, matches: 1, linesAdded: 1, linesRemoved: 1 },
        { path: second, matches: 1, linesAdded: 2, linesRemoved: 1 },
      ],
    })
    await expect(readFile(first, 'utf8')).resolves.toBe('const value = 2\n')
    await expect(readFile(second, 'utf8')).resolves.toBe('const value = 2\nconst extra = 3\n')
  })

  it('rolls back earlier files when a later edit fails', async () => {
    const root = await tempRoot('ta-multi-file-edit-')
    const first = join(root, 'first.ts')
    const second = join(root, 'second.ts')
    await writeFile(first, 'const value = 1\n')
    await writeFile(second, 'const other = 1\n')
    const ctx = await setup(root)

    const result = await run(ctx, {
      edits: [
        { file_path: 'first.ts', old_string: 'value = 1', new_string: 'value = 2' },
        { file_path: 'second.ts', old_string: 'missing', new_string: 'value = 2' },
      ],
    })

    expect(result.isError).toBe(true)
    await expect(readFile(first, 'utf8')).resolves.toBe('const value = 1\n')
    await expect(readFile(second, 'utf8')).resolves.toBe('const other = 1\n')
  })

  it('previews the complete operation and publishes no changes', async () => {
    const root = await tempRoot('ta-multi-file-edit-')
    const file = join(root, 'preview.ts')
    await writeFile(file, 'const value = 1\n')
    const ctx = await setup(root)

    const result = await run(ctx, {
      edits: [{ file_path: 'preview.ts', old_string: 'value = 1', new_string: 'value = 2' }],
      preview: true,
    })

    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ mode: 'preview', atomic: true, changedFiles: 1 })
    expect((result.value as { diff?: string }).diff).toBe([
      'diff --git a/preview.ts b/preview.ts',
      '--- a/preview.ts',
      '+++ b/preview.ts',
      '@@ -1,1 +1,1 @@',
      '-const value = 1',
      '+const value = 2',
    ].join('\n'))
    await expect(readFile(file, 'utf8')).resolves.toBe('const value = 1\n')
  })

  it('reports no diff when the edit is applied', async () => {
    const root = await tempRoot('ta-multi-file-edit-')
    await writeFile(join(root, 'applied.ts'), 'const value = 1\n')
    const ctx = await setup(root)

    const result = await run(ctx, {
      edits: [{ file_path: 'applied.ts', old_string: 'value = 1', new_string: 'value = 2' }],
    })

    expect(result.isError).toBe(false)
    expect(result.value).not.toHaveProperty('diff')
  })

  it('counts every replaced occurrence under replace_all', async () => {
    const root = await tempRoot('ta-multi-file-edit-')
    await writeFile(join(root, 'many.ts'), 'let a = 1\nlet b = 1\nlet c = 1\n')
    const ctx = await setup(root)

    const result = await run(ctx, {
      edits: [{ file_path: 'many.ts', old_string: ' = 1', new_string: ' = 2' }],
      replace_all: true,
    })

    expect(result.value).toMatchObject({ files: [{ path: join(root, 'many.ts'), matches: 3, linesAdded: 3, linesRemoved: 3 }] })
    await expect(readFile(join(root, 'many.ts'), 'utf8')).resolves.toBe('let a = 2\nlet b = 2\nlet c = 2\n')
  })

  it('renders per-file added and removed line totals', () => {
    expect(MultiFileEdit.formatResult({
      mode: 'apply', atomic: true, changedFiles: 1,
      files: [{ path: 'src/example.ts', matches: 1, lineDelta: 1, linesAdded: 2, linesRemoved: 1 }],
    })).toContain('src/example.ts  (+2 -1)')
  })

  it('rejects a path outside the workspace before writing anything', async () => {
    const root = await tempRoot('ta-multi-file-edit-')
    const outside = await tempRoot('ta-multi-file-outside-')
    await writeFile(join(outside, 'other.ts'), 'value = 1\n')
    const ctx = await setup(root)

    const result = await run(ctx, {
      edits: [{ file_path: join(outside, 'other.ts'), old_string: 'value = 1', new_string: 'value = 2' }],
    })

    expect(result.isError).toBe(true)
    expect(result.error?.message).toMatch(/outside the workspace/)
    await expect(readFile(join(outside, 'other.ts'), 'utf8')).resolves.toBe('value = 1\n')
  })

  it('rejects an absent path', async () => {
    const root = await tempRoot('ta-multi-file-edit-')
    await writeFile(join(root, 'here.ts'), 'value = 1\n')
    const ctx = await setup(root)

    const missing = await run(ctx, {
      edits: [{ file_path: 'missing.ts', old_string: 'a', new_string: 'b' }],
    })
    expect(missing.isError).toBe(true)
    expect(missing.error?.message).toMatch(/does not exist/)
  })

  it('applies several entries for one file in order and reports one row for it', async () => {
    const root = await tempRoot('ta-multi-file-edit-')
    await writeFile(join(root, 'here.ts'), 'value = 1\nother = 1\n')
    await writeFile(join(root, 'there.ts'), 'x = 1\n')
    const ctx = await setup(root)

    const result = await run(ctx, {
      edits: [
        { file_path: 'here.ts', old_string: 'value = 1', new_string: 'value = 2' },
        { file_path: 'there.ts', old_string: 'x = 1', new_string: 'x = 2' },
        { file_path: 'here.ts', old_string: 'value = 2', new_string: 'value = 3' },
        { file_path: 'here.ts', old_string: 'other = 1', new_string: 'other = 9' },
      ],
    })

    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ changedFiles: 2, files: [{ path: join(root, 'here.ts'), matches: 3 }, { path: join(root, 'there.ts'), matches: 1 }] })
    await expect(readFile(join(root, 'here.ts'), 'utf8')).resolves.toBe('value = 3\nother = 9\n')
    await expect(readFile(join(root, 'there.ts'), 'utf8')).resolves.toBe('x = 2\n')
  })

  it('names the failing entry and leaves every file unchanged', async () => {
    const root = await tempRoot('ta-multi-file-edit-')
    await writeFile(join(root, 'here.ts'), 'value = 1\n')
    await writeFile(join(root, 'there.ts'), 'x = 1\n')
    const ctx = await setup(root)

    const result = await run(ctx, {
      edits: [
        { file_path: 'here.ts', old_string: 'value = 1', new_string: 'value = 2' },
        { file_path: 'there.ts', old_string: 'does not appear', new_string: 'y' },
      ],
    })

    expect(result.isError).toBe(true)
    expect(result.error?.message).toMatch(/edit 2 of 2 \(.*there\.ts\) failed, so every file was left unchanged/)
    await expect(readFile(join(root, 'here.ts'), 'utf8')).resolves.toBe('value = 1\n')
    await expect(readFile(join(root, 'there.ts'), 'utf8')).resolves.toBe('x = 1\n')
  })

  it('previews several entries for one file without changing it', async () => {
    const root = await tempRoot('ta-multi-file-edit-')
    await writeFile(join(root, 'here.ts'), 'value = 1\n')
    const ctx = await setup(root)

    const result = await run(ctx, {
      edits: [
        { file_path: 'here.ts', old_string: 'value = 1', new_string: 'value = 2' },
        { file_path: 'here.ts', old_string: 'value = 2', new_string: 'value = 3' },
      ],
      preview: true,
    })

    expect(result.value).toMatchObject({ mode: 'preview', changedFiles: 1 })
    // Two entries on one file show one combined change, from the first before to the last after.
    expect((result.value as { diff?: string }).diff).toContain('-value = 1\n+value = 3')
    await expect(readFile(join(root, 'here.ts'), 'utf8')).resolves.toBe('value = 1\n')
  })

  it('restores every file when a configured check fails', async () => {
    const root = await tempRoot('ta-multi-file-edit-')
    await writeFile(join(root, 'a.ts'), 'value = 1\n')
    await writeFile(join(root, 'b.ts'), 'value = 1\n')
    const ctx = await setup(root, {
      commands: [{ name: 'reject', argv: [process.execPath, '-e', 'console.error("bad code"); process.exit(1)'] }],
    })

    const result = await run(ctx, {
      edits: [
        { file_path: 'a.ts', old_string: 'value = 1', new_string: 'value = 2' },
        { file_path: 'b.ts', old_string: 'value = 1', new_string: 'value = 2' },
      ],
    })

    expect(result.isError).toBe(true)
    expect(result.error?.message).toMatch(/validation failed: reject exited with exit code 1/)
    // Both writes landed before the check ran, so only the rollback explains this.
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('value = 1\n')
    await expect(readFile(join(root, 'b.ts'), 'utf8')).resolves.toBe('value = 1\n')
  })
})

describe('multi_file_edit argument contract', () => {
  it('exposes the owned limits and pure helpers', () => {
    expect(MultiFileEdit.MAX_FILES).toBe(100)
    expect(MultiFileEdit.countMatches('a a a', 'a', true)).toBe(3)
    expect(MultiFileEdit.countMatches('a a a', 'a', false)).toBe(1)
    expect(MultiFileEdit.countMatches('bbb', 'a', true)).toBe(0)
    expect(() => { MultiFileEdit.validateArgs({ edits: [] }) }).toThrow(/at least one file edit/)
    expect(() => { MultiFileEdit.validateArgs({ edits: [{ file_path: 'a', old_string: 'x', new_string: 'x' }] }) })
      .toThrow(/must differ/)
    expect(MultiFileEdit.formatResult({ mode: 'preview', atomic: true, changedFiles: 0, files: [] }))
      .toContain('no files changed')
    expect(MultiFileEdit.formatResult({ mode: 'preview', atomic: true, changedFiles: 0, files: [], diff: '' }))
      .not.toContain('\n\n')
    expect(MultiFileEdit.formatResult({
      mode: 'preview',
      atomic: true,
      changedFiles: 1,
      files: [{ path: 'a.ts', matches: 1, lineDelta: 0, linesAdded: 1, linesRemoved: 1 }],
      diff: '@@ -1,1 +1,1 @@\n-x\n+y',
    })).toBe('Previewed literal edits for 1 file (no files changed):\na.ts  (+1 -1)\n\n@@ -1,1 +1,1 @@\n-x\n+y')
    expect(MultiFileEdit.patchPath('/w/src/a.ts', '/w')).toBe('src/a.ts')
    expect(MultiFileEdit.patchPath('C:\\w\\src\\a.ts', 'C:\\w\\')).toBe('src/a.ts')
    expect(MultiFileEdit.patchPath('/elsewhere/a.ts', '/w')).toBe('/elsewhere/a.ts')
    expect(MultiFileEdit.netChanges([
      { path: 'a.ts', before: '1', after: '2' },
      { path: 'b.ts', before: 'x', after: 'y' },
      { path: 'a.ts', before: '2', after: '3' },
    ])).toEqual([
      { path: 'a.ts', before: '1', after: '3' },
      { path: 'b.ts', before: 'x', after: 'y' },
    ])
  })
})
