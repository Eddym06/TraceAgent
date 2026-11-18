/**
 * Edge cases of the checkpoint tree: empty and unusual trees, calls without a session, files that
 * are absent or deleted, the cap on automatic nodes, and the arguments `editedPaths` ignores.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import { ToolCallId } from '@eddym06/traceagent-llm'
import { MAX_AUTO_CHECKPOINTS, autoCheckpoint, editedPaths, registerCheckpointTools, renderTree } from '../src/checkpoint.ts'
import type { CheckpointStore } from '../src/checkpoint.ts'

const roots: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

async function tempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  roots.push(root)
  return root
}

async function setup(workspace: string, store: CheckpointStore | undefined): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety)
  registerCheckpointTools(ctx, () => store)
  return ctx
}

function editExec(args: unknown, agent?: unknown): never {
  return {
    callId: ToolCallId('edges'),
    name: 'edit',
    arguments: args,
    signal: new AbortController().signal,
    ...agent === undefined ? {} : { agent },
  } as never
}

async function run(ctx: Context, name: string, args: Record<string, unknown> = {}): Promise<{ isError: boolean; text: string }> {
  const result = await ctx.tools.execute({ callId: ToolCallId(`edges-${name}`), name, arguments: args, signal: new AbortController().signal })
  return { isError: result.isError, text: JSON.stringify(result.content) }
}

function chain(length: number, head: string): string {
  const nodes = Array.from({ length }, (_, index) => ({
    id: `cp-${String(index + 1)}`,
    parent: index === 0 ? null : `cp-${String(index)}`,
    label: `node ${String(index + 1)}`,
    createdAt: '',
    files: [],
    auto: true,
  }))
  return JSON.stringify({ head, next: length + 1, nodes })
}

describe('rendering and argument reading', () => {
  it('renders an empty tree and marks automatic nodes', () => {
    expect(renderTree({ head: null, nodes: [] })).toBe('No checkpoints yet.')
    expect(renderTree({ head: 'cp-1', nodes: [{ id: 'cp-1', parent: null, label: 'l', createdAt: '', files: [{ path: 'a', existed: false }], auto: true }] }))
      .toBe('cp-1  [auto] l  (1 file) <- current')
  })

  it('ignores arguments that name no file', () => {
    expect(editedPaths('edit', null)).toEqual([])
    expect(editedPaths('edit', { file_path: 5 })).toEqual([])
    expect(editedPaths('multi_file_edit', { edits: 'none' })).toEqual([])
    expect(editedPaths('multi_file_edit', { edits: [{ file_path: 7 }, { file_path: 'x' }] })).toEqual(['x'])
  })
})

describe('tools without a session', () => {
  it('say that a checkpoint needs a session', async () => {
    const ctx = await setup(await tempRoot('cp-edge-ws-'), undefined)

    const result = await run(ctx, 'checkpoint_list')

    expect(result.isError).toBe(true)
    expect(result.text).toContain('checkpoints need a session')
  })
})

describe('checkpoint_diff', () => {
  it('reports an empty tree, an unknown id, and each kind of file state', async () => {
    const workspace = await tempRoot('cp-edge-ws-')
    const store = { dir: await tempRoot('cp-edge-store-') }
    const ctx = await setup(workspace, store)
    const empty = await run(ctx, 'checkpoint_diff')
    expect(empty.isError).toBe(true)
    expect(empty.text).toContain('no checkpoints yet')

    await writeFile(join(workspace, 'kept.txt'), 'same\n')
    await writeFile(join(workspace, 'gone.txt'), 'bye\n')
    for (const file of ['kept.txt', 'gone.txt', 'never.txt']) {
      expect((await autoCheckpoint(ctx, editExec({ file_path: file }), store))?.id).toBeDefined()
    }
    await rm(join(workspace, 'gone.txt'))
    const asked = await run(ctx, 'checkpoint_diff', { id: 'cp-9' })
    expect(asked.text).toContain('unknown checkpoint: cp-9')

    const kept = await run(ctx, 'checkpoint_diff', { id: 'cp-1' })
    expect(kept.text).toContain('kept.txt: unchanged')
    const gone = await run(ctx, 'checkpoint_diff', { id: 'cp-2' })
    expect(gone.text).toContain('gone.txt: deleted since')
    const never = await run(ctx, 'checkpoint_diff')
    expect(never.text).toContain('never.txt: absent in both')
  })
})

describe('checkpoint_restore', () => {
  it('leaves a file that was absent then and is still absent', async () => {
    const workspace = await tempRoot('cp-edge-ws-')
    const store = { dir: await tempRoot('cp-edge-store-') }
    const ctx = await setup(workspace, store)
    await autoCheckpoint(ctx, editExec({ file_path: 'never.txt' }), store)

    const result = await run(ctx, 'checkpoint_restore', { id: 'cp-1' })

    expect(result.isError).toBe(false)
    expect(result.text).toContain('Restored 0 file(s) and removed 0')
  })
})

describe('automatic checkpoints', () => {
  it('remembers an absent file once and refuses a directory', async () => {
    const workspace = await tempRoot('cp-edge-ws-')
    const store = { dir: await tempRoot('cp-edge-store-') }
    const ctx = await setup(workspace, store)

    expect((await autoCheckpoint(ctx, editExec({ file_path: 'new.txt' }), store))?.id).toBe('cp-1')
    expect(await autoCheckpoint(ctx, editExec({ file_path: 'new.txt' }), store)).toBeUndefined()

    await mkdir(join(workspace, 'folder'))
    await expect(autoCheckpoint(ctx, editExec({ file_path: 'folder' }), store)).rejects.toThrow('not a regular file')
  })

  it('resolves paths against the calling session workspace', async () => {
    const workspace = await tempRoot('cp-edge-ws-')
    const store = { dir: await tempRoot('cp-edge-store-') }
    const ctx = await setup(workspace, store)
    await writeFile(join(workspace, 'a.txt'), 'x\n')
    const agent = { session: { header: { cwd: workspace } } }

    const node = await autoCheckpoint(ctx, editExec({ file_path: 'a.txt' }, agent), store)

    expect(node?.files.map(file => ({ path: file.path, existed: file.existed }))).toEqual([{ path: 'a.txt', existed: true }])
  })

  it('keys a target the backend reports as inside by its full path when it is not below the root', async () => {
    const workspace = await tempRoot('cp-edge-ws-')
    const elsewhere = await tempRoot('cp-edge-other-')
    const store = { dir: await tempRoot('cp-edge-store-') }
    const ctx = await setup(workspace, store)
    await writeFile(join(elsewhere, 'b.txt'), 'x\n')
    vi.spyOn(ctx.fs, 'contains').mockReturnValue(true)

    const node = await autoCheckpoint(ctx, editExec({ file_path: join(elsewhere, 'b.txt') }), store)

    expect(node?.files[0]?.path.endsWith('b.txt')).toBe(true)
    expect(node?.files[0]?.path).not.toBe('b.txt')
  })

  it('drops the oldest leaf that is not current once the cap is exceeded', async () => {
    const workspace = await tempRoot('cp-edge-ws-')
    const store = { dir: await tempRoot('cp-edge-store-') }
    const ctx = await setup(workspace, store)
    await writeFile(join(workspace, 'a.txt'), 'x\n')
    await writeFile(join(store.dir, 'tree.json'), chain(MAX_AUTO_CHECKPOINTS, 'cp-1'))

    const node = await autoCheckpoint(ctx, editExec({ file_path: 'a.txt' }), store)

    const tree = JSON.parse(await readFile(join(store.dir, 'tree.json'), 'utf8')) as { nodes: { id: string }[] }
    expect(node?.id).toBe(`cp-${String(MAX_AUTO_CHECKPOINTS + 1)}`)
    expect(tree.nodes).toHaveLength(MAX_AUTO_CHECKPOINTS)
    expect(tree.nodes.some(entry => entry.id === `cp-${String(MAX_AUTO_CHECKPOINTS)}`)).toBe(false)
  })

  it('keeps every node when no leaf can be dropped', async () => {
    const workspace = await tempRoot('cp-edge-ws-')
    const store = { dir: await tempRoot('cp-edge-store-') }
    const ctx = await setup(workspace, store)
    await writeFile(join(workspace, 'a.txt'), 'x\n')
    await writeFile(join(store.dir, 'tree.json'), chain(MAX_AUTO_CHECKPOINTS, `cp-${String(MAX_AUTO_CHECKPOINTS)}`))

    await autoCheckpoint(ctx, editExec({ file_path: 'a.txt' }), store)

    const tree = JSON.parse(await readFile(join(store.dir, 'tree.json'), 'utf8')) as { nodes: unknown[] }
    expect(tree.nodes).toHaveLength(MAX_AUTO_CHECKPOINTS + 1)
  })
})
