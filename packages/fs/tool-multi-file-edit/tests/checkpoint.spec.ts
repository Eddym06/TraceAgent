import { mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import { ToolCallId } from '@eddym06/traceagent-llm'
import { autoCheckpoint, editedPaths, lineDelta, registerCheckpointTools, renderTree } from '../src/checkpoint.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

async function tempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  roots.push(root)
  return root
}

async function setup(workspace: string, store: string): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety)
  registerCheckpointTools(ctx, () => ({ dir: store }))
  return ctx
}

/** Save the named files the way the harness does before an edit; returns the new node id. */
async function save(ctx: Context, store: string, files: string[]): Promise<string | undefined> {
  const exec = { callId: ToolCallId('save'), name: 'multi_file_edit', arguments: { edits: files.map(file_path => ({ file_path })) }, signal: new AbortController().signal } as never
  return (await autoCheckpoint(ctx, exec, { dir: store }))?.id
}

async function run(ctx: Context, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const result = await ctx.tools.execute({
    callId: ToolCallId(`cp-${name}`),
    name,
    arguments: args,
    signal: new AbortController().signal,
  })
  if (result.isError) throw new Error(JSON.stringify(result.content))
  return JSON.stringify(result.content)
}

describe('checkpoint tree', () => {
  it('restores a file, removes one created later, and branches from the restored point', async () => {
    const workspace = await tempRoot('cp-ws-')
    const store = await tempRoot('cp-store-')
    const ctx = await setup(workspace, store)
    await writeFile(join(workspace, 'a.txt'), 'one\n')

    expect(await save(ctx, store, ['a.txt', 'b.txt'])).toBe('cp-1')
    await writeFile(join(workspace, 'a.txt'), 'two\nextra\n')
    await writeFile(join(workspace, 'b.txt'), 'new file\n')
    expect(await save(ctx, store, ['a.txt', 'b.txt'])).toBe('cp-2')

    expect(await run(ctx, 'checkpoint_diff', { id: 'cp-1' })).toContain('a.txt: changed')
    expect(await run(ctx, 'checkpoint_diff', { id: 'cp-1' })).toContain('b.txt: created since')

    await run(ctx, 'checkpoint_restore', { id: 'cp-1' })
    expect(await readFile(join(workspace, 'a.txt'), 'utf8')).toBe('one\n')
    await expect(stat(join(workspace, 'b.txt'))).rejects.toThrow()

    // A checkpoint taken after restoring branches from cp-1, not from cp-2.
    await writeFile(join(workspace, 'a.txt'), 'three\n')
    expect(await save(ctx, store, ['a.txt'])).toBe('cp-3')
    const tree = await run(ctx, 'checkpoint_list')
    expect(tree).toContain('cp-3')
    const stored = JSON.parse(await readFile(join(store, 'tree.json'), 'utf8')) as { nodes: { parent?: string }[] }
    expect(stored.nodes[2]?.parent).toBe('cp-1')
  })

  it('refuses a path outside the workspace and an unknown checkpoint', async () => {
    const workspace = await tempRoot('cp-ws-')
    const store = await tempRoot('cp-store-')
    const ctx = await setup(workspace, store)
    await expect(save(ctx, store, ['../outside.txt'])).rejects.toThrow(/outside the workspace/)
    await expect(run(ctx, 'checkpoint_restore', { id: 'cp-9' })).rejects.toThrow(/unknown checkpoint/)
  })
})

describe('checkpoint helpers', () => {
  it('renders children under their parent and marks the current one', () => {
    const node = (id: string, parent: string | null) => ({ id, parent, label: id, createdAt: '', files: [] })
    const text = renderTree({ head: 'cp-2', nodes: [node('cp-1', null), node('cp-2', 'cp-1')] })
    expect(text).toBe('cp-1  cp-1  (0 files)\n  cp-2  cp-2  (0 files) <- current')
  })

  it('counts added and removed lines', () => {
    expect(lineDelta('a\nb\n', 'a\nc\nd\n')).toEqual({ added: 2, removed: 1 })
  })
})

describe('automatic checkpoints', () => {
  it('names the files an edit will change', () => {
    expect(editedPaths('edit', { file_path: 'a.ts' })).toEqual(['a.ts'])
    expect(editedPaths('write', { file_path: 'b.ts' })).toEqual(['b.ts'])
    expect(editedPaths('replace_lines', { file_path: 'c.ts', start_line: 1, end_line: 1 })).toEqual(['c.ts'])
    expect(editedPaths('delete', { file_path: 'd.ts' })).toEqual(['d.ts'])
    expect(editedPaths('multi_file_edit', { edits: [{ file_path: 'x' }, { file_path: 'y' }] })).toEqual(['x', 'y'])
    expect(editedPaths('multi_file_edit', { edits: [{ file_path: 'x' }], preview: true })).toEqual([])
    expect(editedPaths('read', { file_path: 'a.ts' })).toEqual([])
  })

  it('saves the pre-edit state once per distinct state and lets it be restored', async () => {
    const workspace = await tempRoot('cp-auto-ws-')
    const store = await tempRoot('cp-auto-store-')
    const ctx = await setup(workspace, store)
    await writeFile(join(workspace, 'a.txt'), 'v1\n')
    const exec = (args: unknown) => ({ callId: ToolCallId('auto'), name: 'edit', arguments: args, signal: new AbortController().signal }) as never

    const first = await autoCheckpoint(ctx, exec({ file_path: 'a.txt' }), { dir: store })
    expect(first?.id).toBe('cp-1')
    // Same content again: nothing new to remember.
    expect(await autoCheckpoint(ctx, exec({ file_path: 'a.txt' }), { dir: store })).toBeUndefined()

    await writeFile(join(workspace, 'a.txt'), 'v2\n')
    const second = await autoCheckpoint(ctx, exec({ file_path: 'a.txt' }), { dir: store })
    expect(second?.id).toBe('cp-2')
    expect(await run(ctx, 'checkpoint_list')).toContain('[auto]')

    await writeFile(join(workspace, 'a.txt'), 'v3\n')
    await run(ctx, 'checkpoint_restore', { id: 'cp-1' })
    expect(await readFile(join(workspace, 'a.txt'), 'utf8')).toBe('v1\n')
  })

  it('does not lose nodes when edits are checkpointed in parallel', async () => {
    const workspace = await tempRoot('cp-par-ws-')
    const store = await tempRoot('cp-par-store-')
    const ctx = await setup(workspace, store)
    for (const name of ['p.txt', 'q.txt', 'r.txt']) await writeFile(join(workspace, name), `${name}\n`)
    const exec = (file: string) => ({ callId: ToolCallId(file), name: 'edit', arguments: { file_path: file }, signal: new AbortController().signal }) as never
    await Promise.all(['p.txt', 'q.txt', 'r.txt'].map(file => autoCheckpoint(ctx, exec(file), { dir: store })))
    const tree = JSON.parse(await readFile(join(store, 'tree.json'), 'utf8')) as { nodes: unknown[] }
    expect(tree.nodes).toHaveLength(3)
  })
})
