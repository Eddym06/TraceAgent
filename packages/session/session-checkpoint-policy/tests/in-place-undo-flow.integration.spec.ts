/**
 * In-place undo over real tools and a real filesystem: a two-turn session that
 * creates, edits, and deletes files, then restores one turn and then both, with
 * a byte-for-byte tree hash as the oracle. It also measures what the journal
 * adds before the first model request.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import AgentRegistry, { type Agent } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import LlmRuntime, { LlmAdapter, ToolCallId, createUserMessage, type GenerateOptions, type StreamChunk } from '@eddym06/traceagent-llm'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import JsonlSessionPersistence from '@eddym06/traceagent-session-persistence-jsonl'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import * as toolFs from '@eddym06/traceagent-tool-fs'
import type { WorkspaceUndoTarget } from '@eddym06/traceagent-workspace-change-journal'
import * as checkpointPolicy from '../src/index.ts'

const contexts: Context[] = []
const homes: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

/** One scripted tool call per model request, then a final text answer. */
class ScriptedAdapter extends LlmAdapter {
  private index = 0
  private first = true
  constructor(
    private readonly calls: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>,
    private readonly onFirstRequest?: () => void,
  ) {
    super()
  }

  async * stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (this.first) { this.first = false; this.onFirstRequest?.() }
    // Even requests run the next scripted call; odd requests answer in text, so
    // each turn consumes exactly one call.
    const call = this.index % 2 === 0 ? this.calls[this.index / 2] : undefined
    this.index += 1
    if (call === undefined) {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'done' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'tool-call' }
    yield {
      type: 'block-end',
      index: 0,
      block: { type: 'tool-call', id: ToolCallId(`call-${this.index}`), name: call.name, arguments: JSON.stringify(call.arguments) },
    }
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') { dispose(); resolve() }
    })
  })
}

/** Byte-for-byte hash of every regular file under a root, path-sorted. */
async function treeHash(root: string): Promise<string> {
  const rows: string[] = []
  async function walk(directory: string, prefix: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relativePath = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) {
        await walk(join(directory, entry.name), relativePath)
        continue
      }
      if (!entry.isFile()) continue
      const bytes = await readFile(join(directory, entry.name))
      rows.push(`${relativePath}:${createHash('sha256').update(bytes).digest('hex')}`)
    }
  }
  await walk(root, '')
  rows.sort()
  return createHash('sha256').update(rows.join('\n')).digest('hex')
}

async function harness(options: {
  journal: boolean
  calls?: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>
  files?: number
}): Promise<{ ctx: Context; workspace: string; agent: Agent; measureFirstRequest: () => Promise<number> }> {
  const home = await mkdtemp(join(tmpdir(), 'ta-inplace-flow-'))
  homes.push(home)
  const workspace = join(home, 'workspace')
  await mkdir(workspace)
  for (let index = 0; index < (options.files ?? 0); index += 1) {
    await writeFile(join(workspace, `seed-${index}.txt`), `${index}\n`)
  }
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  await ctx.plugin(JsonlSessionPersistence, { root: join(home, 'sessions'), compression: 'none' })
  await ctx.plugin(checkpointPolicy, {
    storePath: join(home, 'checkpoints'),
    viewsRoot: join(home, 'branch-views'),
    spares: { enabled: false },
    isolation: { mode: 'never' },
    changeJournal: { root: join(home, 'journal'), enabled: options.journal },
    warmNewSessions: false,
    prewarmDelayMs: 0,
  })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(toolFs)
  const timing = { firstAt: undefined as number | undefined }
  ctx.llm.registerAdapter(['scripted'], new ScriptedAdapter(options.calls ?? [], () => { timing.firstAt ??= performance.now() }))
  const agent = await ctx.agentLoop.create(SessionId('in-place-flow'), { provider: 'scripted', model: 'scripted' }, { cwd: workspace })
  return {
    ctx,
    workspace,
    agent,
    /** Milliseconds from the moment this is called to the first model request. */
    measureFirstRequest: async (): Promise<number> => {
      timing.firstAt = undefined
      const started = performance.now()
      agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
      await waitForIdle(ctx, agent)
      return timing.firstAt === undefined ? Number.NaN : timing.firstAt - started
    },
  }
}

describe('in-place undo over real tools', () => {
  it('does not retain or remove an excluded model when undoing a mixed turn', async () => {
    const { ctx, workspace, agent } = await harness({
      journal: true,
      calls: [{ name: 'write', arguments: { file_path: 'weights.pt', content: 'modified weights' } }],
    })
    await writeFile(join(workspace, 'weights.pt'), 'original weights')
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'modify weights' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    expect(await readFile(join(workspace, 'weights.pt'), 'utf8')).toBe('modified weights')
    const journal = ctx.get('workspaceChangeJournal')!
    const records = await journal.list('in-place-flow')
    expect(records[0]?.limits).toContain('change-journal-limit')
    expect(records[0]?.entries[0]?.beforeHash).toBeUndefined()
    const undo = ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget
    const result = await undo.undo({ sessionId: 'in-place-flow', fromTurn: 1, allowLimited: true, partial: true })
    expect(result.applied).toEqual([])
    expect(result.conflicts).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'weights.pt', reason: 'prior-unavailable' })]))
    expect(await readFile(join(workspace, 'weights.pt'), 'utf8')).toBe('modified weights')
  }, 60_000)

  /** Two turns that write, edit, and remove real files through the fs tools. */
  async function twoTurns(): Promise<{
    ctx: Context
    workspace: string
    hashes: { initial: string; afterFirst: string; afterSecond: string }
  }> {
    const { ctx, workspace, agent } = await harness({
      journal: true,
      calls: [
        { name: 'write', arguments: { file_path: 'created.txt', content: 'new\n' } },
        { name: 'edit', arguments: { file_path: 'seed.txt', old_string: 'seed', new_string: 'edited' } },
      ],
    })
    await writeFile(join(workspace, 'seed.txt'), 'seed\n')
    const initial = await treeHash(workspace)
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'first' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    const afterFirst = await treeHash(workspace)
    expect(afterFirst).not.toBe(initial)
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'second' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    const afterSecond = await treeHash(workspace)
    expect(afterSecond).not.toBe(afterFirst)
    return { ctx, workspace, hashes: { initial, afterFirst, afterSecond } }
  }

  it('restores the last turn byte for byte', async () => {
    const first = await twoTurns()
    const undo = first.ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget

    const plan = await undo.undo({ sessionId: 'in-place-flow', fromTurn: 2, dryRun: true })
    expect(plan.dryRun).toBe(true)
    expect(await treeHash(first.workspace)).toBe(first.hashes.afterSecond)

    const undone = await undo.undo({ sessionId: 'in-place-flow', fromTurn: 2 })
    expect(undone.conflicts).toEqual([])
    expect(await treeHash(first.workspace)).toBe(first.hashes.afterFirst)
  }, 60_000)

  it('restores the whole session byte for byte', async () => {
    const second = await twoTurns()
    const undo = second.ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget

    const undone = await undo.undo({ sessionId: 'in-place-flow', fromTurn: 1 })

    expect(undone.conflicts).toEqual([])
    expect(undone.applied.length).toBeGreaterThan(0)
    expect(await treeHash(second.workspace)).toBe(second.hashes.initial)
  }, 60_000)

  it('keeps the tree identical when a hand edit blocks the undo', async () => {
    const { ctx, workspace, agent } = await harness({
      journal: true,
      calls: [{ name: 'write', arguments: { file_path: 'created.txt', content: 'new\n' } }],
    })
    const initial = await treeHash(workspace)
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'first' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    await writeFile(join(workspace, 'created.txt'), 'hand\n')
    const handEdited = await treeHash(workspace)

    const undo = ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget
    const blocked = await undo.undo({ sessionId: 'in-place-flow', fromTurn: 1 })
    expect(blocked.applied).toEqual([])
    expect(blocked.conflicts).toEqual([{ path: 'created.txt', reason: 'content-changed' }])
    expect(await treeHash(workspace)).toBe(handEdited)

    // Resolving the conflict and retrying finishes the same turn.
    await writeFile(join(workspace, 'created.txt'), 'new\n')
    const partial = await undo.undo({ sessionId: 'in-place-flow', fromTurn: 1, partial: true })
    expect(partial.applied).toEqual([{ path: 'created.txt', action: 'removed' }])
    expect(await treeHash(workspace)).toBe(initial)
  }, 60_000)

  it('adds no measurable delay before the first model request', async () => {
    const samples: { withJournal: number[]; without: number[] } = { withJournal: [], without: [] }
    for (let round = 0; round < 3; round += 1) {
      for (const journal of [true, false]) {
        const { ctx, measureFirstRequest } = await harness({
          journal,
          files: 500,
          calls: [{ name: 'write', arguments: { file_path: 'probe.txt', content: 'x\n' } }],
        })
        const measured = await measureFirstRequest()
        expect(Number.isNaN(measured)).toBe(false)
        if (journal) samples.withJournal.push(measured)
        else samples.without.push(measured)
        await ctx.fiber.dispose()
      }
    }
    const median = (values: number[]): number => [...values].sort((a, b) => a - b).at(Math.floor(values.length / 2)) as number
    const withJournal = median(samples.withJournal)
    const without = median(samples.without)
    // The journal reads only the files a turn mutates, so the difference stays
    // inside the noise of a turn that also writes a session log.
    expect(Math.abs(withJournal - without)).toBeLessThan(Math.max(500, without * 0.5))
    process.stdout.write(`in-place turn to first model request: journal ${withJournal.toFixed(0)} ms vs none ${without.toFixed(0)} ms\n`)
  }, 120_000)
})

describe('in-place undo of delete and replace_lines', () => {
  /** Turn one deletes a file and turn two replaces and then removes lines of another, through the real tools. */
  async function deleteAndReplace(): Promise<{
    ctx: Context
    workspace: string
    hashes: { initial: string; afterDelete: string; afterReplace: string }
  }> {
    const { ctx, workspace, agent } = await harness({
      journal: true,
      calls: [
        { name: 'delete', arguments: { file_path: 'doomed.txt' } },
        { name: 'replace_lines', arguments: { file_path: 'notes.txt', start_line: 2, end_line: 3, new_text: 'TWO\nTHREE\nEXTRA' } },
      ],
    })
    await writeFile(join(workspace, 'doomed.txt'), 'keep me\n')
    await writeFile(join(workspace, 'notes.txt'), 'one\r\ntwo\r\nthree\r\nfour\r\n')
    const initial = await treeHash(workspace)
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'delete' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    const afterDelete = await treeHash(workspace)
    expect(afterDelete).not.toBe(initial)
    await expect(readFile(join(workspace, 'doomed.txt'), 'utf8')).rejects.toThrow(/ENOENT/)
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'replace' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    const afterReplace = await treeHash(workspace)
    expect(afterReplace).not.toBe(afterDelete)
    expect(await readFile(join(workspace, 'notes.txt'), 'utf8')).toBe('one\r\nTWO\r\nTHREE\r\nEXTRA\r\nfour\r\n')
    return { ctx, workspace, hashes: { initial, afterDelete, afterReplace } }
  }

  it('restores the replaced lines byte for byte, then the deleted file', async () => {
    const run = await deleteAndReplace()
    const undo = run.ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget

    const lines = await undo.undo({ sessionId: 'in-place-flow', fromTurn: 2 })
    expect(lines.conflicts).toEqual([])
    expect(await treeHash(run.workspace)).toBe(run.hashes.afterDelete)

    const file = await undo.undo({ sessionId: 'in-place-flow', fromTurn: 1 })
    expect(file.conflicts).toEqual([])
    expect(await treeHash(run.workspace)).toBe(run.hashes.initial)
    expect(await readFile(join(run.workspace, 'doomed.txt'), 'utf8')).toBe('keep me\n')
  }, 60_000)

  it('restores both turns at once', async () => {
    const run = await deleteAndReplace()
    const undo = run.ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget

    const undone = await undo.undo({ sessionId: 'in-place-flow', fromTurn: 1 })

    expect(undone.conflicts).toEqual([])
    expect(await treeHash(run.workspace)).toBe(run.hashes.initial)
  }, 60_000)
})
