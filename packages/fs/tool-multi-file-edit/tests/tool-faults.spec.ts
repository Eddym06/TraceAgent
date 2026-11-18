/**
 * `multi_file_edit` argument validation and the failures that land after planning: a target that
 * stops being a file, a non-Error failure from the backend, a rollback that cannot restore, and an
 * automatic checkpoint that fails. Faults are injected on the mounted services.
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
import EditValidation from '@eddym06/traceagent-edit-validation'
import { ToolCallId } from '@eddym06/traceagent-llm'
import * as MultiFileEdit from '../src/index.ts'
import { MAX_FILES, validateArgs } from '../src/index.ts'

const checkpoint = vi.hoisted(() => ({ failure: undefined as unknown }))

vi.mock('../src/checkpoint.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/checkpoint.ts')>()
  return {
    ...actual,
    autoCheckpoint: async (...args: Parameters<typeof actual.autoCheckpoint>) => {
      if (checkpoint.failure !== undefined) throw checkpoint.failure
      return await actual.autoCheckpoint(...args)
    },
  }
})

const roots: string[] = []
const savedHome = process.env['TA_HOME']

afterEach(async () => {
  vi.restoreAllMocks()
  checkpoint.failure = undefined
  if (savedHome === undefined) delete process.env['TA_HOME']
  else process.env['TA_HOME'] = savedHome
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

async function tempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  roots.push(root)
  return root
}

async function setup(root: string): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety)
  await ctx.plugin(EditValidation)
  await ctx.plugin(MultiFileEdit)
  return ctx
}

async function run(ctx: Context, arguments_: unknown, agent?: unknown): Promise<{ isError: boolean; text: string }> {
  const result = await ctx.tools.execute({
    callId: ToolCallId('multi-file-edit-faults'),
    name: 'multi_file_edit',
    arguments: arguments_,
    signal: new AbortController().signal,
    ...agent === undefined ? {} : { agent: agent as never },
  })
  return { isError: result.isError, text: result.content.map(block => ('text' in block ? block.text : '')).join('') }
}

const entry = { file_path: 'a.ts', old_string: 'one', new_string: 'two' }

describe('validateArgs', () => {
  it('rejects a missing or oversized edit list', () => {
    expect(() => { validateArgs({ edits: 'nope' as never }) }).toThrow('at least one')
    expect(() => { validateArgs({ edits: [] }) }).toThrow('at least one')
    expect(() => { validateArgs({ edits: Array.from({ length: MAX_FILES + 1 }, () => entry) }) }).toThrow('more than')
  })

  it('rejects a blank path, an empty old string, and a no-op pair', () => {
    expect(() => { validateArgs({ edits: [{ ...entry, file_path: ' ' }] }) }).toThrow('file_path must be a non-empty string')
    expect(() => { validateArgs({ edits: [{ ...entry, old_string: '' }] }) }).toThrow('old_string must be a non-empty string for a.ts')
    expect(() => { validateArgs({ edits: [{ ...entry, new_string: 'one' }] }) }).toThrow('must differ')
  })
})

describe('multi_file_edit failures after planning', () => {
  it('refuses a directory as an edit target', async () => {
    const root = await tempRoot('mfe-faults-')
    await mkdir(join(root, 'a.ts'))
    const ctx = await setup(root)

    const result = await run(ctx, { edits: [entry] })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('not a regular file')
  })

  it('stops and restores when a target stops being a file after the transaction began', async () => {
    const root = await tempRoot('mfe-faults-')
    await writeFile(join(root, 'a.ts'), 'one\n')
    const ctx = await setup(root)
    const begin = ctx.executionSafety.begin.bind(ctx.executionSafety)
    let began = false
    vi.spyOn(ctx.executionSafety, 'begin').mockImplementation(async (...args) => {
      const transaction = await begin(...args)
      began = true
      return transaction
    })
    const stat = ctx.fs.stat.bind(ctx.fs)
    vi.spyOn(ctx.fs, 'stat').mockImplementation(async (target, signal) => began ? undefined : await stat(target, signal))

    const result = await run(ctx, { edits: [entry] })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('not a regular file')
    expect(await readFile(join(root, 'a.ts'), 'utf8')).toBe('one\n')
  })

  it('names the failing entry when the backend throws a non-Error', async () => {
    const root = await tempRoot('mfe-faults-')
    await writeFile(join(root, 'a.ts'), 'one\n')
    const ctx = await setup(root)
    vi.spyOn(ctx.fs, 'editText').mockRejectedValue('backend exploded')

    const result = await run(ctx, { edits: [entry] })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('edit 1 of 1')
    expect(result.text).toContain('backend exploded')
  })

  it('reports the files a failed rollback could not restore', async () => {
    const root = await tempRoot('mfe-faults-')
    await writeFile(join(root, 'a.ts'), 'one\n')
    const ctx = await setup(root)
    vi.spyOn(ctx.fs, 'editText').mockRejectedValue(new Error('edit refused'))
    vi.spyOn(ctx.fs, 'writeBytes').mockRejectedValue(new Error('disk locked'))

    const result = await run(ctx, { edits: [entry] })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('edit refused')
    expect(result.text).toContain('the rollback could not restore 1 file(s)')
    expect(result.text).toContain('disk locked')
  })
})

describe('a validation that throws a non-Error', () => {
  it('still reports the failed rollback', async () => {
    const root = await tempRoot('mfe-faults-')
    await writeFile(join(root, 'a.ts'), 'one\n')
    const ctx = await setup(root)
    vi.spyOn(ctx.editValidation, 'verify').mockRejectedValue('validator crashed')
    vi.spyOn(ctx.fs, 'writeBytes').mockRejectedValue(new Error('disk locked'))

    const result = await run(ctx, { edits: [entry] })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('validator crashed')
    expect(result.text).toContain('the rollback could not restore')
  })
})

describe('automatic checkpoint failures', () => {
  it('never blocks the edit, whatever was thrown', async () => {
    const root = await tempRoot('mfe-faults-')
    process.env['TA_HOME'] = await tempRoot('mfe-faults-home-')
    await writeFile(join(root, 'a.ts'), 'one\n')
    const ctx = await setup(root)
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => undefined)
    checkpoint.failure = 'plain failure'
    const agent = { id: 'faults-session', session: { id: 'faults-session', header: { cwd: root } } }

    const result = await run(ctx, { edits: [entry] }, agent)

    expect(result.isError).toBe(false)
    expect(await readFile(join(root, 'a.ts'), 'utf8')).toBe('two\n')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('automatic checkpoint skipped: plain failure'))
  })
})
