import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  copyFixtureTree, decodeSessionLog, extractMetrics, isInfrastructureError, judge, loadTasks, personaOverlay, renderComparison,
  selfCheck, specialToolPatches, summarize, type BenchFile, type LogEvent, type Metrics, type Task,
} from './agent-evals.ts'

const TASKS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '.agents', 'evals', 'agent', 'tasks')

let scratch: string
beforeEach(() => { scratch = mkdtempSync(join(tmpdir(), 'agent-evals-spec-')) })
afterEach(() => { rmSync(scratch, { recursive: true, force: true }) })

/** Write a tiny task fixture whose verification is a single node expression. */
function fixtureTask(id: string, options: { verify: string; solved?: boolean; extra?: Partial<Task> }): Task {
  const dir = join(scratch, 'tasks', id)
  mkdirSync(join(dir, 'workspace'), { recursive: true })
  writeFileSync(join(dir, 'workspace', 'state.txt'), 'before\n')
  if (options.solved) {
    mkdirSync(join(dir, 'solution'), { recursive: true })
    writeFileSync(join(dir, 'solution', 'state.txt'), 'after\n')
  }
  const spec = { id, title: id, prompt: 'do it', verify: [['node', '-e', options.verify]], ...options.extra }
  writeFileSync(join(dir, 'task.json'), JSON.stringify(spec))
  return { ...spec, dir }
}

describe('fixture tasks', () => {
  it('loads every shipped task and filters by id', () => {
    const all = loadTasks(TASKS_ROOT)
    expect(all.map(task => task.id)).toEqual([
      'browser-click-secret', 'debug-crash', 'dedupe-refactor', 'fix-failing-tests', 'implement-from-spec',
      'investigate-readonly', 'rename-and-feature', 'scope-discipline', 'symbol-rename-decoys',
    ])
    expect(loadTasks(TASKS_ROOT, ['debug-crash']).map(task => task.id)).toEqual(['debug-crash'])
  })

  it('rejects an unknown task id and a task.json whose id differs from its directory', () => {
    expect(() => loadTasks(TASKS_ROOT, ['no-such-task'])).toThrow(/unknown task no-such-task/)
    mkdirSync(join(scratch, 'tasks', 'dir-name'), { recursive: true })
    writeFileSync(join(scratch, 'tasks', 'dir-name', 'task.json'), JSON.stringify({ id: 'other', title: '', prompt: '', verify: [] }))
    expect(() => loadTasks(join(scratch, 'tasks'))).toThrow(/does not match directory "dir-name"/)
  })

  it('keeps README and manifest files from being read as repository files by suffixing them, and strips the suffix on copy', () => {
    const task = loadTasks(TASKS_ROOT, ['rename-and-feature'])[0]!
    expect(existsSync(join(task.dir, 'workspace', 'README.md'))).toBe(false)
    expect(existsSync(join(task.dir, 'workspace', 'package.json'))).toBe(false)
    const copy = join(scratch, 'copy')
    copyFixtureTree(join(task.dir, 'workspace'), copy)
    expect(existsSync(join(copy, 'README.md'))).toBe(true)
    expect((JSON.parse(readFileSync(join(copy, 'package.json'), 'utf8')) as { type: string }).type).toBe('module')
  })

  it('every shipped task is sound: it fails before the agent runs and its reference solution passes', () => {
    for (const task of loadTasks(TASKS_ROOT)) {
      expect(selfCheck(task, join(scratch, 'check', task.id)), task.id).toEqual([])
    }
  }, 180_000)

  it('flags a task that already passes, a failing reference solution and a read-only task that fails', () => {
    const passesAlready = fixtureTask('passes', { verify: '0', solved: true })
    expect(selfCheck(passesAlready, join(scratch, 'c1'))).toEqual(['verification already passes before the agent runs'])

    const badSolution = fixtureTask('bad', { verify: "process.exit(require('fs').readFileSync('state.txt','utf8')==='never\\n'?0:1)", solved: true })
    expect(selfCheck(badSolution, join(scratch, 'c2'))).toEqual([expect.stringMatching(/^reference solution fails: verify `node -e .*` exited 1$/)])

    const brokenReadOnly = fixtureTask('ro', { verify: 'process.exit(1)' })
    expect(selfCheck(brokenReadOnly, join(scratch, 'c3'))[0]).toMatch(/^read-only task fails its own verification/)
  })
})

describe('judging a run', () => {
  it('passes only when verification, answer patterns and unchanged files all hold', () => {
    const task = fixtureTask('judged', {
      verify: "process.exit(require('fs').readFileSync('state.txt','utf8')==='after\\n'?0:1)",
      solved: true,
      extra: { answer: { mustMatch: ['\\bthree\\b', 'retry\\.js'] }, unchanged: ['state.txt'] },
    })
    const run = join(scratch, 'run')
    copyFixtureTree(join(task.dir, 'workspace'), run)
    const failures = judge(task, run, 'It is four, in queue.js')
    expect(failures).toEqual([
      expect.stringContaining('exited 1'),
      'answer does not match /\\bthree\\b/',
      'answer does not match /retry\\.js/',
    ])

    writeFileSync(join(run, 'state.txt'), 'after\n')
    expect(judge(task, run, 'THREE retries, enforced in Retry.js')).toEqual(['state.txt changed but must stay unchanged'])
    rmSync(join(run, 'state.txt'))
    expect(judge(task, run, 'three retry.js')).toContain('state.txt changed but must stay unchanged')
  })

  it('requires the answer to carry the value the task wrote to a file during the run', () => {
    const task = fixtureTask('issued', { verify: '0', extra: { answer: { mustContainFile: 'issued.txt' } } })
    const run = join(scratch, 'run')
    copyFixtureTree(join(task.dir, 'workspace'), run)

    expect(judge(task, run, 'the code is ABCD')).toEqual(['issued.txt was not written, so there is no value for the answer to contain'])
    writeFileSync(join(run, 'issued.txt'), 'ABCD\n')
    expect(judge(task, run, 'the code is ABCD')).toEqual([])
    expect(judge(task, run, 'the code is WXYZ')).toEqual(['answer does not contain the value in issued.txt'])
  })

  it('judges the reference solution of such a task with the value it wrote', () => {
    const task = fixtureTask('issued-solved', { verify: 'process.exit(0)', solved: true, extra: { answer: { mustContainFile: 'state.txt' } } })
    expect(selfCheck(task, join(scratch, 'c'))).toEqual(['verification already passes before the agent runs'])
  })

  it('reads the original of an unchanged fixture file that is stored with the fixture suffix', () => {
    const task = fixtureTask('suffixed', { verify: '0', extra: { unchanged: ['package.json'] } })
    writeFileSync(join(task.dir, 'workspace', 'package.json.fixture'), '{"type":"module"}\n')
    const run = join(scratch, 'run')
    copyFixtureTree(join(task.dir, 'workspace'), run)
    expect(judge(task, run, '')).toEqual([])
  })
})

describe('session log decoding', () => {
  it('joins concatenated zstd frames and parses each JSON line', () => {
    const rows = [{ type: 'session' }, { type: 'step/start', time: 1 }, { type: 'step/end', time: 2 }]
    const frames = rows.map(row => zstdCompressSync(Buffer.from(`${JSON.stringify(row)}\n`)))
    expect(decodeSessionLog(Buffer.concat(frames))).toEqual(rows)
  })
})

function assistant(calls: { name: string; args: object }[], usage?: object): LogEvent {
  return {
    type: 'assistant/message',
    data: {
      message: { content: [{ type: 'text', text: 'hi' }, ...calls.map(call => ({ type: 'tool-call', name: call.name, arguments: JSON.stringify(call.args) }))] },
      ...usage === undefined ? {} : { usage },
    },
  }
}

describe('metrics', () => {
  it('summarizes planning, edit style, parallelism, verification, reminders and tokens', () => {
    const events: LogEvent[] = [
      { type: 'session' },
      { type: 'step/start', time: 1000 },
      assistant([{ name: 'read', args: { file_path: 'C:\\W\\Math.js' } }, { name: 'read', args: { file_path: 'b.js' } }, { name: 'todo_write', args: {} }], { inputTokens: 100, outputTokens: 10, cacheReadTokens: 50 }),
      { type: 'step/start', time: 2000 },
      assistant([
        { name: 'write', args: { file_path: 'c:/w/math.js' } },
        { name: 'edit', args: { file_path: 'b.js' } },
        { name: 'multi_file_edit', args: { edits: [], preview: true } },
        { name: 'write', args: { file_path: 'new.js' } },
      ], { inputTokens: 200, outputTokens: 20 }),
      { type: 'step/start', time: 3000 },
      assistant([{ name: 'bash', args: { command: 'npm test' } }, { name: 'bash', args: {} }], { inputTokens: 5 }),
      { type: 'user/message', data: { source: { kind: 'plugin', plugin: 'verify-before-finish' } } },
      { type: 'user/message', data: { source: { kind: 'user' } } },
      { type: 'turn/end', time: 11_000 },
    ]

    const metrics = extractMetrics(events)

    expect(metrics).toMatchObject({
      steps: 3, toolCalls: 9, maxParallel: 4, planned: true, targetedEdits: 2, wholeFileWrites: 1,
      changedFiles: true, verifiedAfterChange: true, reminders: 1,
      inputTokens: 305, outputTokens: 30, cacheReadTokens: 50, seconds: 10,
    })
    expect(metrics.byTool).toEqual({ read: 2, todo_write: 1, write: 2, edit: 1, multi_file_edit: 1, bash: 2 })
  })

  it('does not count a check that ran before the last change, a preview, or an unreadable argument string', () => {
    const events: LogEvent[] = [
      assistant([{ name: 'bash', args: { command: 'pnpm run typecheck' } }, { name: 'edit', args: { file_path: 'a.ts' } }]),
      {
        type: 'assistant/message',
        data: { message: { content: [{ type: 'tool-call', name: 'bash', arguments: '{not json' }] } },
      },
    ]

    const metrics = extractMetrics(events)

    expect(metrics.changedFiles).toBe(true)
    expect(metrics.verifiedAfterChange).toBe(false)
    expect(metrics.toolCalls).toBe(3)
    expect(metrics.seconds).toBe(0)
  })

  it('reports a read-only run as having changed nothing', () => {
    const metrics = extractMetrics([assistant([{ name: 'read', args: { file_path: 'a' } }, { name: 'read', args: {} }])])
    expect(metrics).toMatchObject({ changedFiles: false, planned: false, targetedEdits: 0, wholeFileWrites: 0 })
  })
})

describe('reports', () => {
  const metrics = (overrides: Partial<Metrics>): Metrics => ({
    steps: 4, toolCalls: 10, byTool: {}, maxParallel: 3, planned: true, targetedEdits: 2, wholeFileWrites: 0, changedFiles: true,
    verifiedAfterChange: true, reminders: 0, inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, seconds: 30, ...overrides,
  })
  const run = (passed: boolean, m: Metrics | null, error = false): BenchFile['runs'][number] => ({
    task: 't', repeat: 1, passed, error, failures: passed ? [] : ['x'], exitCode: 0, timedOut: false, answer: '', metrics: m,
  })
  const file = (label: string, runs: BenchFile['runs']): BenchFile => ({ label, startedAt: '', cli: '', personaFile: null, patches: [], specialTools: true, runs })

  it('aggregates medians, means and rates, ignoring read-only runs in the rate metrics', () => {
    const summary = summarize(file('a', [
      run(true, metrics({ steps: 2, seconds: 10 })),
      run(false, metrics({
        steps: 6, planned: false, targetedEdits: 0, verifiedAfterChange: false, wholeFileWrites: 3, reminders: 1, seconds: 40,
      })),
      run(true, metrics({ changedFiles: false, planned: false, steps: 4, seconds: 20 })),
      run(false, null),
    ]))

    expect(summary).toMatchObject({
      label: 'a', runs: 4, passRate: 50, medianSteps: 4, medianToolCalls: 10, medianSeconds: 20,
      plannedRate: 50, targetedEditRate: 50, verifiedRate: 50, wholeFileWrites: 1, reminders: 0,
    })
  })

  it('reports zeros for a file with no runs and renders one column per file', () => {
    const empty = summarize(file('empty', []))
    expect(empty).toMatchObject({ runs: 0, passRate: 0, medianSteps: 0, meanInputTokens: 0, plannedRate: 0 })
    const table = renderComparison([empty, summarize(file('b', [run(true, metrics({}))]))])
    expect(table.split('\n')[0]).toBe('| metric | empty | b |')
    expect(table).toContain('| pass rate % | 0 | 100 |')
  })

  it('leaves infrastructure errors out of the pass rate and counts them', () => {
    const summary = summarize(file('x', [run(true, metrics({})), run(false, null, true), run(false, null, true)]))
    expect(summary).toMatchObject({ runs: 3, errors: 2, passRate: 100 })
    expect(renderComparison([summary])).toContain('| infrastructure errors (left out of every rate) | 2 |')
  })

  it('treats a non-zero exit with no log, and no timeout, as an infrastructure error', () => {
    expect(isInfrastructureError({ timedOut: false, exitCode: 1, hasLog: false })).toBe(true)
    expect(isInfrastructureError({ timedOut: false, exitCode: null, hasLog: false })).toBe(true)
    expect(isInfrastructureError({ timedOut: true, exitCode: null, hasLog: false })).toBe(false)
    expect(isInfrastructureError({ timedOut: false, exitCode: 1, hasLog: true })).toBe(false)
    expect(isInfrastructureError({ timedOut: false, exitCode: 0, hasLog: false })).toBe(false)
  })

  it('takes the mean of the two middle values for an even run count', () => {
    const summary = summarize(file('even', [run(true, metrics({ steps: 2 })), run(true, metrics({ steps: 5 }))]))
    expect(summary.medianSteps).toBe(3.5)
  })
})

describe('special tool overlays', () => {
  it('writes one overlay per required tool group that inserts the plugin rows', () => {
    const files = specialToolPatches(['browser'], scratch)
    expect(files).toEqual([join(scratch, 'special-browser.yml')])
    const text = readFileSync(files[0] as string, 'utf8')
    expect(text).toContain("name: '@eddym06/traceagent-tool-browser/service'")
    expect(text).toContain("name: '@eddym06/traceagent-tool-browser'")
    expect(specialToolPatches([], scratch)).toEqual([])
  })

  it('is required by the shipped browser task and by no other task', () => {
    const required = loadTasks(TASKS_ROOT).filter(task => (task.requires ?? []).length > 0).map(task => task.id)
    expect(required).toEqual(['browser-click-secret'])
  })
})

describe('persona overlay', () => {
  it('indents the persona under personaPrefix, keeps blank lines empty and sets the working-directory suffix', () => {
    expect(personaOverlay('You are {{model}}.\n\n- a\n\n')).toBe(
      '- id: system-prompt\n  config:\n    personaSuffix: Your working directory is {{cwd}}.\n    personaPrefix: |-\n      You are {{model}}.\n\n      - a\n',
    )
  })
})
