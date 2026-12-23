/**
 * Real composition of the external change watcher: a real agent loop, the real
 * local filesystem, real child processes as the external writers, the real
 * change journal and undo, and the worker-thread watcher. Covers what a turn
 * records, what its undo state reports, how a conflict is explained, and that
 * leaving the option off changes nothing.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import AgentRegistry, { type Agent } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import LlmRuntime, { LlmAdapter, ToolCallId, createUserMessage, type GenerateOptions, type StreamChunk } from '@eddym06/traceagent-llm'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import type { SessionEvent } from '@eddym06/traceagent-session'
import JsonlSessionPersistence from '@eddym06/traceagent-session-persistence-jsonl'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@eddym06/traceagent-tools'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import { CHANGE_JOURNAL_AFTER_READ_FAILED } from '@eddym06/traceagent-workspace-change-journal'
import type { ExternalTimeline, WorkspaceUndoTarget } from '@eddym06/traceagent-workspace-change-journal'
import * as checkpointPolicy from '../src/index.ts'
import type { ExternalWatchConfig, ExternalWatchRegistry } from '../src/index.ts'
import { runNode, sha } from './external-watch-kit.ts'

const contexts: Context[] = []
const homes: string[] = []
const SESSION = 'ext-integration'

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

/** One scripted tool call per model request, then a closing text. */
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
  home: string
  workspace: string
  journalRoot: string
  agent: Agent
}

const WRITE_FILE = 'require("node:fs").writeFileSync(require("node:path").join(process.argv[1], process.argv[2]), process.argv[3])'

// Replaces the file in one step, so the watcher never reads it between the truncate and the write.
const REPLACE_FILE = 'const fs=require("node:fs"),path=require("node:path");const next=path.join(path.dirname(process.argv[1]),path.basename(process.argv[1])+".next");fs.writeFileSync(next,process.argv[3]);fs.renameSync(next,path.join(process.argv[1],process.argv[2]))'

async function harness(options: {
  calls: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>
  externalWatch?: ExternalWatchConfig | undefined
  journalEnabled?: boolean
}): Promise<Harness> {
  const home = await mkdtemp(join(tmpdir(), 'ta-extw-integration-'))
  homes.push(home)
  const workspace = join(home, 'workspace')
  await mkdir(workspace)
  const journalRoot = join(home, 'journal')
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
    changeJournal: {
      root: journalRoot,
      ...options.journalEnabled === undefined ? {} : { enabled: options.journalEnabled },
      untracked: { write_probe: 'fs-tracked', write_then_clobber: 'fs-tracked', noop: 'read-only' },
      ...options.externalWatch === undefined ? {} : { externalWatch: { batchMs: 20, ...options.externalWatch } },
    },
    warmNewSessions: false,
    prewarmDelayMs: 0,
  })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.llm.registerAdapter(['mock'], new SequenceAdapter(options.calls))
  ctx.tools.register(defineContentToolFixture({
    name: 'write_probe',
    description: 'Write a file through the filesystem seam.',
    parameters: { name: { type: 'string', required: true }, text: { type: 'string', required: true } },
    async execute(args) {
      await ctx.fs.writeText(await ctx.fs.resolve(args.name), args.text)
      return [{ type: 'text', text: 'wrote' }]
    },
  }))
  ctx.tools.register(defineContentToolFixture({
    name: 'write_then_clobber',
    description: 'Write through the seam, then let another process overwrite the same file before the tool returns.',
    parameters: { name: { type: 'string', required: true }, text: { type: 'string', required: true }, clobber: { type: 'string', required: true } },
    async execute(args) {
      await ctx.fs.writeText(await ctx.fs.resolve(args.name), args.text)
      await runNode(REPLACE_FILE, [workspace, args.name, args.clobber])
      // The watcher reports the clobber a few milliseconds late; the turn must still see it when it ends.
      await new Promise<void>((resolve) => { setTimeout(resolve, 150) })
      return [{ type: 'text', text: 'wrote and clobbered' }]
    },
  }))
  ctx.tools.register(defineContentToolFixture({
    name: 'bash',
    description: 'A command interpreter stand-in: runs a child process that writes a file outside the seam.',
    parameters: { name: { type: 'string', required: true }, text: { type: 'string', required: true } },
    async execute(args) {
      await runNode(WRITE_FILE, [workspace, args.name, args.text])
      await new Promise<void>((resolve) => { setTimeout(resolve, 150) })
      return [{ type: 'text', text: 'ran' }]
    },
  }))
  ctx.tools.register(defineContentToolFixture({
    name: 'noop',
    description: 'Do nothing.',
    parameters: {},
    async execute() { return [{ type: 'text', text: 'ok' }] },
  }))
  const agent = await ctx.agentLoop.create(SessionId(SESSION), { provider: 'mock', model: 'mock' }, { cwd: workspace })
  return { ctx, home, workspace, journalRoot, agent }
}

async function runTurn(harnessed: Harness, text: string): Promise<void> {
  harnessed.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await waitForIdle(harnessed.ctx, harnessed.agent)
}

type TurnEndEvent = Extract<SessionEvent, { type: 'turn/end' }>

function endEvent(agent: Agent, turn: number): TurnEndEvent | undefined {
  return agent.session.snapshotEvents().find(
    (event): event is TurnEndEvent => event.type === 'turn/end' && event.data.turn === turn,
  )
}

/** A service the plugin provides under a name the typed registry does not declare. */
function provided(ctx: Context, name: string): unknown {
  const lookup = ctx as unknown as { get(name: string): unknown }
  return lookup.get(name)
}

function services(ctx: Context): { timeline: ExternalTimeline; watchers: ExternalWatchRegistry } | undefined {
  return provided(ctx, 'workspaceExternalChanges') as { timeline: ExternalTimeline; watchers: ExternalWatchRegistry } | undefined
}

describe('the watcher inside an in-place turn', () => {
  it('does not report the agent\'s own file write as external', async () => {
    const rig = await harness({
      calls: [{ name: 'write_probe', arguments: { name: 'own.txt', text: 'agent text' } }],
      externalWatch: { enabled: true },
    })
    await runTurn(rig, 'write')
    expect(endEvent(rig.agent, 1)?.data).toMatchObject({ undo: { journalTurn: 1, state: 'tracking' } })
    const watching = services(rig.ctx)
    expect(watching).toBeDefined()
    // A canary from another process proves the earlier events were processed.
    await runNode(WRITE_FILE, [rig.workspace, 'canary.txt', 'c'])
    const tracker = watching?.watchers.get(SESSION)
    const deadline = Date.now() + 10_000
    let records = (await watching?.timeline.read(SESSION))?.records ?? []
    while (!records.some(record => record.path === 'canary.txt') && Date.now() < deadline) {
      await tracker?.flush()
      records = (await watching?.timeline.read(SESSION))?.records ?? []
      await new Promise<void>((resolve) => { setTimeout(resolve, 40) })
    }
    expect(records.some(record => record.path === 'canary.txt')).toBe(true)
    expect(records.some(record => record.path === 'own.txt')).toBe(false)
  })

  it('records a change a shell command made, attributed to that command and turn', async () => {
    const rig = await harness({
      calls: [{ name: 'bash', arguments: { name: 'from-shell.txt', text: 'shell output' } }],
      externalWatch: { enabled: true },
    })
    await runTurn(rig, 'run it')
    const records = (await services(rig.ctx)?.timeline.read(SESSION))?.records ?? []
    const record = records.find(entry => entry.path === 'from-shell.txt')
    expect(record).toMatchObject({ phase: 'shell', turn: 1, tools: ['bash'], afterHash: sha('shell output') })
    // The shell comparison still journals the file; the turn stays partial because the writer is unverified.
    expect(endEvent(rig.agent, 1)?.data.undo).toMatchObject({ state: 'partial', reasons: ['shell-not-tracked'] })
  })

  it('explains a turn whose journaled file was overwritten by another process before the turn ended', async () => {
    const rig = await harness({
      calls: [{ name: 'write_then_clobber', arguments: { name: 'shared.txt', text: 'agent version', clobber: 'someone else' } }],
      externalWatch: { enabled: true },
    })
    await runTurn(rig, 'write')
    const undo = endEvent(rig.agent, 1)?.data.undo
    expect(undo?.reasons).toContain('external-change-detected')
    expect(undo?.reasons).toContain(CHANGE_JOURNAL_AFTER_READ_FAILED)
    const records = (await services(rig.ctx)?.timeline.read(SESSION))?.records ?? []
    expect(records.find(entry => entry.path === 'shared.txt')).toMatchObject({ kind: 'modified', afterHash: sha('someone else'), turn: 1 })
  })

  it('names the external change that explains an undo conflict', async () => {
    const rig = await harness({
      calls: [{ name: 'write_probe', arguments: { name: 'doc.txt', text: 'agent text' } }],
      externalWatch: { enabled: true },
    })
    await runTurn(rig, 'write')
    // Between turns, after the tool's activity window has passed, another process replaces the file the turn wrote.
    await new Promise<void>((resolve) => { setTimeout(resolve, 600) })
    await runNode(WRITE_FILE, [rig.workspace, 'doc.txt', 'edited elsewhere'])
    const watching = services(rig.ctx)
    const tracker = watching?.watchers.get(SESSION)
    const deadline = Date.now() + 10_000
    while (!(await watching?.timeline.read(SESSION))?.records.some(record => record.path === 'doc.txt') && Date.now() < deadline) {
      await tracker?.flush()
      await new Promise<void>((resolve) => { setTimeout(resolve, 40) })
    }
    const undo = provided(rig.ctx, 'workspaceUndo') as WorkspaceUndoTarget
    const report = await undo.undo({ sessionId: SESSION, fromTurn: 1, dryRun: true })
    expect(report.conflicts).toHaveLength(1)
    expect(report.conflicts[0]).toMatchObject({ path: 'doc.txt', reason: 'content-changed', external: { change: 'modified', phase: 'idle' } })
    expect(await readFile(join(rig.workspace, 'doc.txt'), 'utf8')).toBe('edited elsewhere')
  })

  it('reports an undo conflict without an explanation when the watcher is off', async () => {
    const rig = await harness({ calls: [{ name: 'write_probe', arguments: { name: 'doc.txt', text: 'agent text' } }] })
    await runTurn(rig, 'write')
    await runNode(WRITE_FILE, [rig.workspace, 'doc.txt', 'edited elsewhere'])
    const undo = provided(rig.ctx, 'workspaceUndo') as WorkspaceUndoTarget
    const report = await undo.undo({ sessionId: SESSION, fromTurn: 1, dryRun: true })
    expect(report.conflicts).toEqual([{ path: 'doc.txt', reason: 'content-changed' }])
  })
})

describe('with the watcher off', () => {
  it('behaves as before: no timeline, no watcher service, the same undo state', async () => {
    const rig = await harness({ calls: [{ name: 'write_probe', arguments: { name: 'own.txt', text: 'agent text' } }] })
    await runTurn(rig, 'write')
    expect(endEvent(rig.agent, 1)?.data).toMatchObject({ undo: { journalTurn: 1, state: 'tracking' } })
    expect(services(rig.ctx)).toBeUndefined()
    await expect(readFile(join(rig.journalRoot, SESSION, 'external', 'changes-v1.jsonl'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('behaves as before when the option is present but disabled', async () => {
    const rig = await harness({
      calls: [{ name: 'write_probe', arguments: { name: 'own.txt', text: 'agent text' } }],
      externalWatch: { enabled: false },
    })
    await runTurn(rig, 'write')
    expect(services(rig.ctx)).toBeUndefined()
    expect(endEvent(rig.agent, 1)?.data).toMatchObject({ undo: { journalTurn: 1, state: 'tracking' } })
  })
})

describe('configuration', () => {
  it('fails at load when the watcher is enabled without the change journal', async () => {
    await expect(harness({ calls: [], externalWatch: { enabled: true }, journalEnabled: false })).rejects.toThrow('requires changeJournal.enabled')
  })

  it('fails at load on an invalid setting', async () => {
    await expect(harness({ calls: [], externalWatch: { enabled: true, ioConcurrency: 0 } })).rejects.toThrow('externalWatch.ioConcurrency must be a positive integer')
  })
})

describe('disposal', () => {
  it('stops the watcher thread when the plugin is disposed', async () => {
    const rig = await harness({
      calls: [{ name: 'noop', arguments: {} }],
      externalWatch: { enabled: true },
    })
    await runTurn(rig, 'go')
    const tracker = services(rig.ctx)?.watchers.get(SESSION)
    expect(tracker?.running).toBe(true)
    await rig.ctx.fiber.dispose()
    expect(tracker?.running).toBe(false)
    await runNode(WRITE_FILE, [rig.workspace, 'after-dispose.txt', 'x'])
    await new Promise<void>((resolve) => { setTimeout(resolve, 150) })
    expect((await tracker?.flush())?.drained).toBe(true)
    await writeFile(join(rig.workspace, 'still-writable.txt'), 'x')
  })

  it('stops a session\'s watcher when the session is disposed', async () => {
    const rig = await harness({
      calls: [{ name: 'noop', arguments: {} }],
      externalWatch: { enabled: true },
    })
    await runTurn(rig, 'go')
    const watching = services(rig.ctx)
    const tracker = watching?.watchers.get(SESSION)
    expect(tracker?.running).toBe(true)
    rig.ctx.emit('session/disposed', rig.agent.session)
    const deadline = Date.now() + 5000
    while (tracker?.running === true && Date.now() < deadline) await new Promise<void>((resolve) => { setTimeout(resolve, 20) })
    expect(tracker?.running).toBe(false)
    expect(watching?.watchers.get(SESSION)).toBeUndefined()
  })
})

describe('coverage the watcher cannot promise', () => {
  it('marks a turn whose watcher could not start because the workspace root is gone', async () => {
    const rig = await harness({
      calls: [{ name: 'noop', arguments: {} }],
      externalWatch: { enabled: true },
    })
    await rm(rig.workspace, { recursive: true })
    await runTurn(rig, 'go')
    expect(endEvent(rig.agent, 1)?.data.undo).toMatchObject({ state: 'partial', reasons: ['external-coverage-incomplete'] })
    expect(services(rig.ctx)?.watchers.get(SESSION)).toBeUndefined()
  })

  it('marks a turn whose external timeline could not be written', async () => {
    const rig = await harness({
      calls: [{ name: 'bash', arguments: { name: 'unrecorded.txt', text: 'x' } }],
      externalWatch: { enabled: true },
    })
    // A file where the timeline directory belongs makes every append fail.
    await mkdir(join(rig.journalRoot, SESSION), { recursive: true })
    await writeFile(join(rig.journalRoot, SESSION, 'external'), 'not a directory')
    await runTurn(rig, 'run it')
    const undo = endEvent(rig.agent, 1)?.data.undo
    expect(undo?.reasons).toContain('external-coverage-incomplete')
    expect(undo?.reasons).toContain('shell-not-tracked')
  })

  it('still starts the watcher when the journal cannot list the session\'s earlier turns', async () => {
    const rig = await harness({
      calls: [{ name: 'noop', arguments: {} }],
      externalWatch: { enabled: true },
    })
    await mkdir(join(rig.journalRoot, SESSION), { recursive: true })
    await writeFile(join(rig.journalRoot, SESSION, 'turns'), 'not a directory')
    await runTurn(rig, 'go')
    expect(endEvent(rig.agent, 1)?.data.undo).toMatchObject({ state: 'unavailable' })
    expect(services(rig.ctx)?.watchers.get(SESSION)?.running).toBe(true)
  })
})
