/**
 * End-to-end integration for in-place turn journaling: a real agent loop, a
 * real local filesystem, the `tools/execute` attribution wrapper, and the
 * `turn/start`/`turn/end` undo fields. Isolated mode keeps its previous
 * behavior, and a journal that cannot open degrades the turn instead of
 * aborting it.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import AgentRegistry, { type Agent } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import LlmRuntime, { LlmAdapter, ToolCallId, createUserMessage, type GenerateOptions, type StreamChunk } from '@eddym06/traceagent-llm'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import type { SessionEvent, WorkspaceTurnCheckpoint } from '@eddym06/traceagent-session'
import JsonlSessionPersistence from '@eddym06/traceagent-session-persistence-jsonl'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@eddym06/traceagent-tools'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import * as toolFs from '@eddym06/traceagent-tool-fs'
import type { WorkspaceUndoTarget } from '@eddym06/traceagent-workspace-change-journal'
import * as checkpointPolicy from '../src/index.ts'
import { isInPlaceCheckpoint } from '../src/index.ts'

const contexts: Context[] = []
const homes: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

class ScriptedAdapter extends LlmAdapter {
  private calls = 0
  async * stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls += 1
    const tool = this.calls % 2 === 1
    if (tool) {
      const id = ToolCallId(`call-${this.calls}`)
      const argumentsJson = JSON.stringify({ text: `value-${this.calls}` })
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'write_probe', arguments: argumentsJson } }
      yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'done' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** Emits one scripted tool call per model request, then stops; keeps the loop inside one turn. */
class SequenceAdapter extends LlmAdapter {
  private index = 0
  constructor(private readonly calls: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>) {
    super()
  }

  async * stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    const call = this.calls[this.index]
    if (call === undefined) {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'done' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    this.index += 1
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

interface Harness {
  ctx: Context
  workspace: string
  journalRoot: string
  agent: Agent
}

async function harness(options: {
  isolation?: { mode: 'never' } | { mode: 'auto' }
  breakJournal?: boolean
  corruptTurn?: boolean
  changeJournal?: {
    enabled?: boolean
    untracked?: Record<string, string>
    externalSnapshot?: { maxFiles?: number; maxBytes?: number; maxConcurrent?: number }
  }
  omitJournalConfig?: boolean
  defaultToolTracking?: boolean
  mountFilesystem?: boolean
  seedJournal?: (journalRoot: string, workspace: string) => Promise<void>
  onContext?: (ctx: Context) => void
}): Promise<Harness> {
  const home = await mkdtemp(join(tmpdir(), 'ta-inplace-integration-'))
  homes.push(home)
  const workspace = join(home, 'workspace')
  await mkdir(workspace)
  const journalRoot = join(home, 'journal')
  if (options.breakJournal === true) await writeFile(journalRoot, 'not a directory')
  if (options.corruptTurn === true) {
    await mkdir(join(journalRoot, 'in-place-integration', 'turns'), { recursive: true })
    await writeFile(join(journalRoot, 'in-place-integration', 'turns', '1.json'), '{not json')
  }
  if (options.seedJournal !== undefined) await options.seedJournal(journalRoot, workspace)

  const ctx = new Context()
  contexts.push(ctx)
  options.onContext?.(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(ToolRuntime)
  if (options.mountFilesystem !== false) await ctx.plugin(LocalFileSystem, { cwd: workspace })
  await ctx.plugin(JsonlSessionPersistence, { root: join(home, 'sessions'), compression: 'none' })
  await ctx.plugin(checkpointPolicy, {
    storePath: join(home, 'checkpoints'),
    viewsRoot: join(home, 'branch-views'),
    spares: { enabled: false },
    isolation: options.isolation ?? { mode: 'never' },
    ...options.omitJournalConfig === true ? {} : {
      changeJournal: {
        root: journalRoot,
        // The fixture tools write through the seam or not at all, and an unlisted
        // name would otherwise make every turn partial.
        ...options.defaultToolTracking === true ? {} : {
          untracked: {
            write_probe: 'fs-tracked',
            noop: 'read-only',
            ...options.changeJournal?.untracked,
          },
        },
        ...options.changeJournal === undefined ? {} : { enabled: options.changeJournal.enabled },
        ...options.changeJournal?.externalSnapshot === undefined ? {} : { externalSnapshot: options.changeJournal.externalSnapshot },
      },
    },
    warmNewSessions: false,
    prewarmDelayMs: 0,
  })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.llm.registerAdapter(['mock'], new ScriptedAdapter())
  ctx.tools.register(defineContentToolFixture({
    name: 'write_probe',
    description: 'Write the probe file.',
    parameters: { text: { type: 'string', required: true } },
    async execute(args) {
      const target = await ctx.fs.resolve('probe.txt')
      await ctx.fs.writeText(target, args.text)
      return [{ type: 'text', text: 'wrote' }]
    },
  }))
  ctx.tools.register(defineContentToolFixture({
    name: 'noop',
    description: 'Do nothing.',
    parameters: {},
    async execute() { return [{ type: 'text', text: 'ok' }] },
  }))

  const agent = await ctx.agentLoop.create(SessionId('in-place-integration'), { provider: 'mock', model: 'mock' }, { cwd: workspace })
  return { ctx, workspace, journalRoot, agent }
}

type TurnStartEvent = Extract<SessionEvent, { type: 'turn/start' }>
type TurnEndEvent = Extract<SessionEvent, { type: 'turn/end' }>

function startEvent(agent: Agent, turn: number): TurnStartEvent | undefined {
  return agent.session.snapshotEvents().find(
    (event): event is TurnStartEvent => event.type === 'turn/start' && event.data.turn === turn,
  )
}

function endEvent(agent: Agent, turn: number): TurnEndEvent | undefined {
  return agent.session.snapshotEvents().find(
    (event): event is TurnEndEvent => event.type === 'turn/end' && event.data.turn === turn,
  )
}

/** Presentation metadata of every tool result the Session logged. */
function resultMeta(agent: Parameters<typeof endEvent>[0]): unknown[] {
  return agent.session.snapshotEvents().flatMap(event => event.type === 'tool/result' ? [event.data.meta] : [])
}

describe('isInPlaceCheckpoint', () => {
  const checkpoint = (rewindable: boolean, reasons?: readonly string[]): WorkspaceTurnCheckpoint => ({
    rewindable,
    ...reasons === undefined ? {} : { nonRewindableReasons: reasons },
    assertHealthy() {},
    release: async () => {},
  })

  it('accepts only the isolation skip reasons', () => {
    expect(isInPlaceCheckpoint(checkpoint(true))).toBe(false)
    expect(isInPlaceCheckpoint(checkpoint(false))).toBe(false)
    expect(isInPlaceCheckpoint(checkpoint(false, ['node-modules-excluded']))).toBe(false)
    expect(isInPlaceCheckpoint(checkpoint(false, ['workspace-too-large']))).toBe(true)
    expect(isInPlaceCheckpoint(checkpoint(false, ['isolation-disabled']))).toBe(true)
  })
})

describe('in-place turn journal', () => {
  it('captures a created file and emits tracking state on both boundaries', async () => {
    const { ctx, workspace, journalRoot, agent } = await harness({})
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'write' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    expect(startEvent(agent, 1)?.data).toMatchObject({ undo: { journalTurn: 1, state: 'tracking' } })
    expect(endEvent(agent, 1)?.data).toMatchObject({ undo: { journalTurn: 1, state: 'tracking' } })
    expect(await readFile(join(workspace, 'probe.txt'), 'utf8')).toBe('value-1')

    const record = JSON.parse(await readFile(join(journalRoot, 'in-place-integration', 'turns', '1.json'), 'utf8')) as {
      sealed: boolean
      entries: { path: string; existedBefore: boolean; beforeHash?: string; afterHash?: string }[]
    }
    expect(record.sealed).toBe(true)
    expect(record.entries).toHaveLength(1)
    expect(record.entries[0]).toMatchObject({ path: 'probe.txt', existedBefore: false })
    expect(record.entries[0]?.beforeHash).toBeUndefined()
    expect(record.entries[0]?.afterHash).toBeDefined()
  })

  it('captures the prior content in a following turn', async () => {
    const { ctx, journalRoot, agent } = await harness({})
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'first' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'second' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    const record = JSON.parse(await readFile(join(journalRoot, 'in-place-integration', 'turns', '2.json'), 'utf8')) as {
      entries: { path: string; existedBefore: boolean; beforeHash?: string; afterHash?: string; size: number }[]
    }
    expect(record.entries).toHaveLength(1)
    expect(record.entries[0]).toMatchObject({ path: 'probe.txt', existedBefore: true, size: 'value-1'.length })
    expect(record.entries[0]?.beforeHash).toBeDefined()
    expect(record.entries[0]?.afterHash).toBeDefined()
    expect(endEvent(agent, 2)?.data).toMatchObject({ undo: { journalTurn: 2, state: 'tracking' } })
  })

  it('keeps isolated checkpoints unchanged and writes no journal entries', async () => {
    const { ctx, journalRoot, agent } = await harness({ isolation: { mode: 'auto' } })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'write' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    expect(startEvent(agent, 1)?.data).toMatchObject({ rewindable: true })
    expect(startEvent(agent, 1)?.data.checkpointManifestId).toBeDefined()
    expect(startEvent(agent, 1)?.data.undo).toBeUndefined()
    expect(endEvent(agent, 1)?.data).toMatchObject({ rewindable: true })
    expect(endEvent(agent, 1)?.data.undo).toBeUndefined()
    await expect(readFile(join(journalRoot, 'in-place-integration', 'turns', '1.json'), 'utf8')).rejects.toThrow()
  }, 60_000)

  it('degrades a corrupt stored turn without aborting', async () => {
    const { ctx, workspace, agent } = await harness({ corruptTurn: true })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'write' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    expect(startEvent(agent, 1)?.data).toMatchObject({
      undo: { journalTurn: 1, state: 'unavailable', reasons: ['change-journal-corrupt'] },
    })
    expect(endEvent(agent, 1)?.data).toMatchObject({
      undo: { journalTurn: 1, state: 'unavailable', reasons: ['change-journal-corrupt'] },
    })
    expect(await readFile(join(workspace, 'probe.txt'), 'utf8')).toBe('value-1')
  })

  it('runs a tool without an agent through the unchanged dispatch path', async () => {
    const { ctx } = await harness({})
    const result = await ctx.tools.execute({
      callId: ToolCallId('no-agent'),
      name: 'noop',
      arguments: {},
      signal: new AbortController().signal,
    })
    expect(result.isError).toBe(false)
  })

  it('continues the turn when the journal cannot open', async () => {
    const { ctx, workspace, journalRoot, agent } = await harness({ breakJournal: true })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'write' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    expect(startEvent(agent, 1)?.data).toMatchObject({
      undo: { journalTurn: 1, state: 'unavailable', reasons: ['change-journal-io'] },
    })
    expect(endEvent(agent, 1)?.data).toMatchObject({
      undo: { journalTurn: 1, state: 'unavailable', reasons: ['change-journal-io'] },
    })
    expect(await readFile(join(workspace, 'probe.txt'), 'utf8')).toBe('value-1')
    await expect(readFile(join(journalRoot, 'in-place-integration', 'turns', '1.json'), 'utf8')).rejects.toThrow()
  })

  it('journals real write, edit, and remove tool calls in one turn', async () => {
    const { ctx, workspace, journalRoot } = await harness({ changeJournal: { untracked: { delete_probe: 'fs-tracked' } } })
    await ctx.plugin(toolFs)
    ctx.tools.register(defineContentToolFixture({
      name: 'delete_probe',
      description: 'Delete a file through ctx.fs.remove.',
      parameters: { file_path: { type: 'string', required: true } },
      async execute(args) {
        const target = await ctx.fs.resolve(args.file_path)
        await ctx.fs.remove(target)
        return [{ type: 'text', text: 'removed' }]
      },
    }))
    await writeFile(join(workspace, 'existing.txt'), 'old\n')
    await writeFile(join(workspace, 'doomed.txt'), 'bye\n')
    ctx.llm.registerAdapter(['scripted-tools'], new SequenceAdapter([
      { name: 'write', arguments: { file_path: 'created.txt', content: 'new\n' } },
      { name: 'edit', arguments: { file_path: 'existing.txt', old_string: 'old', new_string: 'new' } },
      { name: 'delete_probe', arguments: { file_path: 'doomed.txt' } },
    ]))
    const agent = await ctx.agentLoop.create(
      SessionId('in-place-tools'),
      { provider: 'scripted-tools', model: 'scripted-tools' },
      { cwd: workspace },
    )
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'mutate' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    expect(await readFile(join(workspace, 'created.txt'), 'utf8')).toBe('new\n')
    expect(await readFile(join(workspace, 'existing.txt'), 'utf8')).toBe('new\n')
    await expect(readFile(join(workspace, 'doomed.txt'), 'utf8')).rejects.toThrow()
    expect(endEvent(agent, 1)?.data).toMatchObject({ undo: { journalTurn: 1, state: 'tracking' } })

    const record = JSON.parse(await readFile(join(journalRoot, 'in-place-tools', 'turns', '1.json'), 'utf8')) as {
      sealed: boolean
      entries: { path: string; existedBefore: boolean; beforeHash?: string; afterHash?: string; size: number }[]
    }
    expect(record.sealed).toBe(true)
    const entries = new Map(record.entries.map(entry => [entry.path, entry]))
    expect([...entries.keys()].sort()).toEqual(['created.txt', 'doomed.txt', 'existing.txt'])
    expect(entries.get('created.txt')).toMatchObject({ existedBefore: false, size: 0 })
    expect(entries.get('created.txt')?.afterHash).toBeDefined()
    expect(entries.get('existing.txt')).toMatchObject({ existedBefore: true, size: 'old\n'.length })
    expect(entries.get('existing.txt')?.beforeHash).toBeDefined()
    expect(entries.get('doomed.txt')).toMatchObject({ existedBefore: true, size: 'bye\n'.length })
    expect(entries.get('doomed.txt')?.afterHash).toBeUndefined()
  })

  it('refuses to seal an agent edit if an external writer changes the file during the turn', async () => {
    const { ctx, workspace, journalRoot } = await harness({ changeJournal: { untracked: { external_probe: 'fs-tracked' } } })
    await ctx.plugin(toolFs)
    await writeFile(join(workspace, 'shared.txt'), 'original')
    ctx.tools.register(defineContentToolFixture({
      name: 'external_probe',
      description: 'Simulate another process editing the workspace.',
      parameters: {},
      async execute() {
        await writeFile(join(workspace, 'shared.txt'), 'external change')
        return [{ type: 'text', text: 'done' }]
      },
    }))
    ctx.llm.registerAdapter(['external-race'], new SequenceAdapter([
      { name: 'write', arguments: { file_path: 'shared.txt', content: 'agent change' } },
      { name: 'external_probe', arguments: {} },
    ]))
    const agent = await ctx.agentLoop.create(SessionId('external-race'), { provider: 'external-race', model: 'external-race' }, { cwd: workspace })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'edit' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    const record = JSON.parse(await readFile(join(journalRoot, 'external-race', 'turns', '1.json'), 'utf8')) as { limits: string[] }
    expect(record.limits).toContain('after-state-read-failed')
    const undo = ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget
    await expect(undo.undo({ sessionId: 'external-race', fromTurn: 1, dryRun: true })).rejects.toMatchObject({ reason: 'turn-unavailable' })
    expect(await readFile(join(workspace, 'shared.txt'), 'utf8')).toBe('external change')
  })

  it('protects direct filesystem writes when an external process changes them before sealing', async () => {
    const { ctx, workspace, journalRoot } = await harness({ changeJournal: { untracked: { external_probe: 'fs-tracked' } } })
    await writeFile(join(workspace, 'probe.txt'), 'original')
    ctx.tools.register(defineContentToolFixture({
      name: 'external_probe', description: 'Simulate an external writer.', parameters: {},
      async execute() {
        await writeFile(join(workspace, 'probe.txt'), 'external change')
        return [{ type: 'text', text: 'done' }]
      },
    }))
    ctx.llm.registerAdapter(['direct-race'], new SequenceAdapter([
      { name: 'write_probe', arguments: { text: 'agent change' } },
      { name: 'external_probe', arguments: {} },
    ]))
    const agent = await ctx.agentLoop.create(SessionId('direct-race'), { provider: 'direct-race', model: 'direct-race' }, { cwd: workspace })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'edit' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    const record = JSON.parse(await readFile(join(journalRoot, 'direct-race', 'turns', '1.json'), 'utf8')) as { limits: string[] }
    expect(record.limits).toContain('after-state-read-failed')
    expect(await readFile(join(workspace, 'probe.txt'), 'utf8')).toBe('external change')
  })

  it('undoes a real turn back to the state before it', async () => {
    const { ctx, workspace, journalRoot, agent } = await harness({})
    await writeFile(join(workspace, 'seed.txt'), 'seed\n')
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'write' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    expect(await readFile(join(workspace, 'probe.txt'), 'utf8')).toBe('value-1')
    const undo = ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget

    const report = await undo.undo({ sessionId: 'in-place-integration', fromTurn: 1 })

    expect(report).toMatchObject({ applied: [{ path: 'probe.txt', action: 'removed' }], conflicts: [], dryRun: false })
    await expect(readFile(join(workspace, 'probe.txt'), 'utf8')).rejects.toThrow()
    expect(await readFile(join(workspace, 'seed.txt'), 'utf8')).toBe('seed\n')
    const record = JSON.parse(await readFile(join(journalRoot, 'in-place-integration', 'turns', '1.json'), 'utf8')) as {
      entries: unknown[]
      undone: { mode: string }
    }
    // The restore went through ctx.fs without adding journal entries or degrading the turn.
    expect(record.entries).toHaveLength(1)
    expect(record.undone.mode).toBe('all')
    expect(endEvent(agent, 1)?.data.undo).toMatchObject({ journalTurn: 1, state: 'tracking' })
  })

  it('undoes only the last turn and reports a hand-edited file as a conflict', async () => {
    const { ctx, workspace, agent } = await harness({})
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'first' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'second' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    // The scripted adapter alternates tool calls and stops, so the second turn writes value-3.
    expect(await readFile(join(workspace, 'probe.txt'), 'utf8')).toBe('value-3')
    const undo = ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget
    await writeFile(join(workspace, 'probe.txt'), 'hand\n')

    const blocked = await undo.undo({ sessionId: 'in-place-integration', fromTurn: 2 })
    expect(blocked.applied).toEqual([])
    expect(blocked.conflicts).toEqual([{ path: 'probe.txt', reason: 'content-changed' }])

    const forced = await undo.undo({ sessionId: 'in-place-integration', fromTurn: 2, force: true })
    expect(forced.applied).toEqual([{ path: 'probe.txt', action: 'restored' }])
    expect(await readFile(join(workspace, 'probe.txt'), 'utf8')).toBe('value-1')
  })

  it('marks a turn partial when a shell tool runs, even if it fails', async () => {
    const { ctx, workspace, journalRoot } = await harness({})
    let calls = 0
    ctx.tools.register(defineContentToolFixture({
      name: 'bash',
      description: 'Pretend to run a shell command.',
      parameters: {},
      async execute() {
        calls += 1
        if (calls === 2) throw new Error('command failed')
        return [{ type: 'text', text: 'ran' }]
      },
    }))
    ctx.llm.registerAdapter(['scripted-shell'], new SequenceAdapter([
      { name: 'bash', arguments: {} },
      { name: 'bash', arguments: {} },
    ]))
    const agent = await ctx.agentLoop.create(
      SessionId('in-place-shell'),
      { provider: 'scripted-shell', model: 'scripted-shell' },
      { cwd: workspace },
    )
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'run' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    expect(calls).toBe(2)
    expect(startEvent(agent, 1)?.data.undo).toMatchObject({ journalTurn: 1, state: 'tracking' })
    expect(endEvent(agent, 1)?.data.undo).toMatchObject({
      state: 'partial',
      reasons: ['shell-not-tracked'],
      untrackedTools: ['bash'],
    })
    const record = JSON.parse(await readFile(join(journalRoot, 'in-place-shell', 'turns', '1.json'), 'utf8')) as {
      untrackedTools?: string[]
    }
    expect(record.untrackedTools).toEqual(['bash'])
    // The undo report names what the turn did not cover.
    const undo = ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget
    expect((await undo.undo({ sessionId: 'in-place-shell', fromTurn: 1, dryRun: true })).untracked).toEqual(['bash'])
  })

  it('captures created, changed and deleted files from a real child process', async () => {
    const { ctx, workspace, journalRoot } = await harness({})
    const observed: string[] = []
    ctx.on('fs/observed', (target) => { observed.push(target.displayPath) })
    await writeFile(join(workspace, 'changed.txt'), 'before')
    await writeFile(join(workspace, 'deleted.txt'), 'keep')
    await writeFile(join(workspace, 'weights.pt'), 'model before')
    ctx.tools.register(defineContentToolFixture({
      name: 'bash', description: 'Run a child process.', parameters: {},
      async execute() {
        const script = "const fs=require('fs');fs.writeFileSync('changed.txt','after');fs.unlinkSync('deleted.txt');fs.writeFileSync('created.txt','new');fs.writeFileSync('weights.pt','model after')"
        await promisify(execFile)(process.execPath, ['-e', script], { cwd: workspace })
        return [{ type: 'text', text: 'ran' }]
      },
    }))
    ctx.llm.registerAdapter(['shell-diff'], new SequenceAdapter([{ name: 'bash', arguments: {} }]))
    const agent = await ctx.agentLoop.create(SessionId('shell-diff'), { provider: 'shell-diff', model: 'shell-diff' }, { cwd: workspace })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'run' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    const record = JSON.parse(await readFile(join(journalRoot, 'shell-diff', 'turns', '1.json'), 'utf8')) as {
      entries: { path: string; origin?: string }[]
    }
    expect(record.entries.map(entry => entry.path).sort()).toEqual(['changed.txt', 'created.txt', 'deleted.txt'])
    expect(record.entries.every(entry => entry.origin === 'shell-comparison')).toBe(true)
    expect(observed.map(path => path.replaceAll('\\', '/').split('/').at(-1)).sort())
      .toEqual(['changed.txt', 'created.txt', 'deleted.txt'])
    expect(endEvent(agent, 1)?.data.undo).toMatchObject({ state: 'partial', untrackedTools: ['bash'] })
    expect(JSON.stringify(agent.session.snapshotEvents().filter(event => event.type === 'tool/result')))
      .toContain('[files changed by this command: modified changed.txt; created created.txt; deleted deleted.txt]')
    expect(resultMeta(agent)).toEqual([{
      changedFiles: {
        files: [
          { path: 'changed.txt', change: 'modified' },
          { path: 'created.txt', change: 'created' },
          { path: 'deleted.txt', change: 'deleted' },
        ],
        omitted: 0,
      },
    }])
    const undo = ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget
    const plan = await undo.undo({ sessionId: 'shell-diff', fromTurn: 1, dryRun: true })
    // Changed and deleted content goes back without asking; removing a created file needs the user.
    expect(plan.conflicts).toEqual([{ path: 'created.txt', reason: 'shell-origin-unknown' }])
    expect(plan.applied.map(entry => entry.path).sort()).toEqual(['changed.txt', 'deleted.txt'])
    const result = await undo.undo({ sessionId: 'shell-diff', fromTurn: 1, force: true })
    expect(result.conflicts).toEqual([])
    expect(result.applied.every(entry => entry.origin === 'shell-comparison')).toBe(true)
    expect(await readFile(join(workspace, 'changed.txt'), 'utf8')).toBe('before')
    expect(await readFile(join(workspace, 'deleted.txt'), 'utf8')).toBe('keep')
    await expect(readFile(join(workspace, 'created.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(workspace, 'weights.pt'), 'utf8')).toBe('model after')
    // What an undo overwrote is kept: redo brings the command's content back.
    await undo.redo('shell-diff')
    expect(await readFile(join(workspace, 'changed.txt'), 'utf8')).toBe('after')
  }, 60_000)

  it('never treats an existing file skipped by the snapshot limit as newly created', async () => {
    const { ctx, workspace, journalRoot } = await harness({ changeJournal: { externalSnapshot: { maxFiles: 1 } } })
    await writeFile(join(workspace, 'a.txt'), 'first')
    await writeFile(join(workspace, 'b.txt'), 'before')
    ctx.tools.register(defineContentToolFixture({
      name: 'bash', description: 'Run a child process.', parameters: {},
      async execute() {
        await promisify(execFile)(process.execPath, ['-e', "require('fs').writeFileSync('b.txt','after')"], { cwd: workspace })
        return [{ type: 'text', text: 'ran' }]
      },
    }))
    ctx.llm.registerAdapter(['limited-shell'], new SequenceAdapter([{ name: 'bash', arguments: {} }]))
    const agent = await ctx.agentLoop.create(SessionId('limited-shell'), { provider: 'limited-shell', model: 'limited-shell' }, { cwd: workspace })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'run' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    const record = JSON.parse(await readFile(join(journalRoot, 'limited-shell', 'turns', '1.json'), 'utf8')) as { entries: { path: string }[] }
    expect(record.entries).toEqual([])
    // Past the limit nothing can be restored, but the change is still named.
    expect(resultMeta(agent)).toEqual([{ changedFiles: { files: [{ path: 'b.txt', change: 'modified' }], omitted: 0 } }])
    expect(endEvent(agent, 1)?.data.undo).toMatchObject({ state: 'partial', untrackedTools: ['bash'] })
    const undo = ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget
    await undo.undo({ sessionId: 'limited-shell', fromTurn: 1 })
    expect(await readFile(join(workspace, 'b.txt'), 'utf8')).toBe('after')
  }, 60_000)

  it('names the files changed while persistent-terminal input ran', async () => {
    const { ctx, workspace } = await harness({})
    ctx.tools.register(defineContentToolFixture({
      name: 'terminal_send', description: 'Send input.', parameters: {},
      async execute() {
        await writeFile(join(workspace, 'typed.txt'), 'x')
        return [{ type: 'text', text: 'sent' }]
      },
    }))
    ctx.llm.registerAdapter(['terminal-input'], new SequenceAdapter([{ name: 'terminal_send', arguments: {} }]))
    const agent = await ctx.agentLoop.create(SessionId('terminal-input'), { provider: 'terminal-input', model: 'terminal-input' }, { cwd: workspace })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'run' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    expect(resultMeta(agent)).toEqual([{ changedFiles: { files: [{ path: 'typed.txt', change: 'created' }], omitted: 0 } }])
  }, 60_000)

  it('does not delete a model moved from an excluded path by a shell command', async () => {
    const { ctx, workspace } = await harness({})
    await writeFile(join(workspace, 'weights.pt'), 'model data')
    ctx.tools.register(defineContentToolFixture({
      name: 'bash', description: 'Move a model.', parameters: {},
      async execute() {
        await promisify(execFile)(process.execPath, ['-e', "require('fs').renameSync('weights.pt','weights.txt')"], { cwd: workspace })
        return [{ type: 'text', text: 'ran' }]
      },
    }))
    ctx.llm.registerAdapter(['move-model'], new SequenceAdapter([{ name: 'bash', arguments: {} }]))
    const agent = await ctx.agentLoop.create(SessionId('move-model'), { provider: 'move-model', model: 'move-model' }, { cwd: workspace })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'run' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    const undo = ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget
    const result = await undo.undo({ sessionId: 'move-model', fromTurn: 1 })
    expect(result.conflicts).toContainEqual({ path: 'weights.txt', reason: 'shell-origin-unknown' })
    expect(await readFile(join(workspace, 'weights.txt'), 'utf8')).toBe('model data')
  }, 60_000)

  it('reuses a shell baseline between consecutive commands in one turn', async () => {
    const { ctx, workspace } = await harness({})
    await writeFile(join(workspace, 'tracked.txt'), 'initial')
    const reads = vi.spyOn(ctx.fs, 'readBytes')
    let call = 0
    ctx.tools.register(defineContentToolFixture({
      name: 'bash', description: 'Run a child process.', parameters: {},
      async execute() {
        call += 1
        await promisify(execFile)(process.execPath, ['-e', `require('fs').writeFileSync('tracked.txt','change-${call}')`], { cwd: workspace })
        return [{ type: 'text', text: 'ran' }]
      },
    }))
    ctx.llm.registerAdapter(['two-shells'], new SequenceAdapter([{ name: 'bash', arguments: {} }, { name: 'bash', arguments: {} }]))
    const agent = await ctx.agentLoop.create(SessionId('two-shells'), { provider: 'two-shells', model: 'two-shells' }, { cwd: workspace })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'run' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    expect(reads.mock.calls.filter(([target]) => target.displayPath.endsWith('tracked.txt'))).toHaveLength(4)
  }, 60_000)

  it('does not attribute overlapping shell changes to either comparison', async () => {
    const { ctx, workspace, journalRoot } = await harness({ changeJournal: { externalSnapshot: { maxConcurrent: 1 } } })
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    let calls = 0
    ctx.tools.register(defineContentToolFixture({
      name: 'bash', description: 'Run overlapping commands.', parameters: {},
      async execute() {
        calls += 1
        const number = calls
        if (number === 1) { entered.resolve(undefined); await release.promise }
        await writeFile(join(workspace, `shell-${number}.txt`), String(number))
        return [{ type: 'text', text: 'ran' }]
      },
    }))
    ctx.llm.registerAdapter(['overlap-a'], new SequenceAdapter([{ name: 'bash', arguments: {} }]))
    ctx.llm.registerAdapter(['overlap-b'], new SequenceAdapter([{ name: 'bash', arguments: {} }]))
    const a = await ctx.agentLoop.create(SessionId('overlap-a'), { provider: 'overlap-a', model: 'x' }, { cwd: workspace })
    const b = await ctx.agentLoop.create(SessionId('overlap-b'), { provider: 'overlap-b', model: 'x' }, { cwd: workspace })
    const aDone = waitForIdle(ctx, a)
    a.followup(createUserMessage({ content: [{ type: 'text', text: 'run' }], source: { kind: 'user' } }))
    try {
      await entered.promise
      const bDone = waitForIdle(ctx, b)
      b.followup(createUserMessage({ content: [{ type: 'text', text: 'run' }], source: { kind: 'user' } }))
      await bDone
    } finally {
      release.resolve(undefined)
      await aDone
    }
    for (const id of ['overlap-a', 'overlap-b']) {
      const record = JSON.parse(await readFile(join(journalRoot, id, 'turns', '1.json'), 'utf8')) as { entries: unknown[]; untrackedTools: string[] }
      expect(record.entries).toEqual([])
      expect(record.untrackedTools).toContain('bash')
    }
  }, 60_000)

  it('classifies an unlisted tool as untracked by default', async () => {
    const { ctx, agent } = await harness({ defaultToolTracking: true })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'write' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    expect(endEvent(agent, 1)?.data.undo).toMatchObject({
      state: 'partial',
      reasons: ['tool-not-tracked'],
      untrackedTools: ['write_probe'],
    })
  })

  it('reports a disabled change journal as the reason a turn has no undo', async () => {
    const { ctx, workspace, agent } = await harness({ changeJournal: { enabled: false } })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'write' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    const unavailable = {
      undo: { journalTurn: 1, state: 'unavailable', reasons: ['change-journal-disabled'] },
    }
    expect(startEvent(agent, 1)?.data).toMatchObject(unavailable)
    expect(endEvent(agent, 1)?.data).toMatchObject(unavailable)
    expect(await readFile(join(workspace, 'probe.txt'), 'utf8')).toBe('value-1')
    expect(ctx.get('workspaceUndo')).toBeUndefined()
  })

  it('journals in place when the deployment omits the journal settings', async () => {
    const { ctx, agent } = await harness({ omitJournalConfig: true })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'write' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    expect(startEvent(agent, 1)?.data).toMatchObject({ undo: { journalTurn: 1, state: 'tracking' } })
    expect(ctx.get('workspaceUndo')).toBeDefined()
  })

  it('warns when a dry run of an in-place undo finds a conflict', async () => {
    const warnings: unknown[][] = []
    const { ctx, workspace, agent } = await harness({
      onContext: (subject) => {
        vi.spyOn(subject.logger, 'warn').mockImplementation((...args: unknown[]) => { warnings.push(args) })
      },
    })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'write' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    await writeFile(join(workspace, 'probe.txt'), 'hand\n')
    const undo = ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget

    const report = await undo.undo({ sessionId: 'in-place-integration', fromTurn: 1, dryRun: true })

    expect(report.conflicts).toEqual([{ path: 'probe.txt', reason: 'content-changed' }])
    expect(warnings.some(args => args[0] === '%s' && String(args[1]).includes('undo dry run'))).toBe(true)
  })

  it('reports a startup recovery that cannot finish without failing the load', async () => {
    const warnings: unknown[][] = []
    const { ctx, journalRoot } = await harness({
      // Recovery needs the filesystem service; without it the sweep rejects instead of guessing.
      mountFilesystem: false,
      onContext: (subject) => {
        vi.spyOn(subject.logger, 'warn').mockImplementation((...args: unknown[]) => { warnings.push(args) })
      },
      seedJournal: async (root, workspace) => {
        await mkdir(join(root, 'in-place-integration', 'turns'), { recursive: true })
        await writeFile(join(root, 'in-place-integration', 'turns', '1.json'), JSON.stringify({
          version: 1,
          sessionId: 'in-place-integration',
          root: workspace,
          turn: 1,
          startedAt: 1,
          sealed: true,
          limits: [],
          entries: [],
        }))
        await writeFile(join(root, 'in-place-integration', 'undo.json'), JSON.stringify({
          version: 1,
          sessionId: 'in-place-integration',
          fromTurn: 1,
          root: workspace,
          startedAt: 1,
          files: [],
        }))
      },
    })
    const undo = ctx.get('workspaceUndo') as unknown as WorkspaceUndoTarget
    await undo.ready()

    // The rejection surfaces one microtask after `ready` resolves.
    await vi.waitFor(() => {
      expect(warnings.some(args => args[0] === 'change journal undo recovery failed: %s' && args[1] instanceof Error)).toBe(true)
    })
    // The plan stays for the next start instead of being reported as finished.
    expect(JSON.parse(await readFile(join(journalRoot, 'in-place-integration', 'undo.json'), 'utf8')))
      .toMatchObject({ fromTurn: 1 })
  })
})
