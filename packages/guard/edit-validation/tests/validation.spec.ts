import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import EditValidation, { formatValidationFailure } from '@eddym06/traceagent-edit-validation'
import type { ValidationOutcome } from '@eddym06/traceagent-edit-validation'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root =>
    rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

/** A check that exits with `code`, printing `text` to the requested stream. */
function check(name: string, code: number, text?: string, stream: 'stdout' | 'stderr' = 'stdout'): { name: string; argv: string[] } {
  const write = stream === 'stdout' ? 'console.log' : 'console.error'
  const body = text === undefined ? `process.exit(${String(code)})` : `${write}(${JSON.stringify(text)}); process.exit(${String(code)})`
  return { name, argv: [process.execPath, '-e', body] }
}

/** Mount the validation service with the given configuration over a fresh root. */
async function setup(config: Record<string, unknown> = {}): Promise<Context> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-edit-validation-'))
  roots.push(root)
  const ctx = new Context()
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(EditValidation, { root, ...config })
  return ctx
}

describe('edit validation failure rendering', () => {
  it('renders nothing for a passing outcome', () => {
    expect(formatValidationFailure({ ok: true, runs: [] })).toBe('')
    expect(formatValidationFailure({ ok: true, runs: [{ name: 'tsc', exitCode: 0, output: 'fine' }] })).toBe('')
  })

  it('names the failing check, its exit code, and its output', () => {
    const outcome: ValidationOutcome = {
      ok: false,
      runs: [
        { name: 'lint', exitCode: 0, output: '' },
        { name: 'tsc', exitCode: 2, output: 'src/a.ts(1,1): error TS1005' },
      ],
    }
    expect(formatValidationFailure(outcome))
      .toBe('validation failed: tsc exited with exit code 2:\nsrc/a.ts(1,1): error TS1005 (the change was not published)')
  })

  it('reports a signal-terminated check and omits empty output', () => {
    expect(formatValidationFailure({ ok: false, runs: [{ name: 'tsc', exitCode: null, output: '' }] }))
      .toBe('validation failed: tsc exited with a signal (the change was not published)')
  })
})

describe('edit validation service', () => {
  it('does nothing when no check is configured', async () => {
    const ctx = await setup()
    expect(ctx.editValidation.commands).toEqual([])
    await expect(ctx.editValidation.verify()).resolves.toEqual({ ok: true, runs: [] })
  })

  it('reports a passing check with its captured output', async () => {
    const ctx = await setup({ commands: [check('build', 0, 'compiled')] })

    const outcome = await ctx.editValidation.verify()

    expect(outcome.ok).toBe(true)
    expect(outcome.runs).toEqual([{ name: 'build', exitCode: 0, output: 'compiled' }])
  })

  it('stops at the first failing check so later checks do not run', async () => {
    const ctx = await setup({
      commands: [check('first', 0), check('second', 3, 'boom'), check('third', 0)],
    })

    const outcome = await ctx.editValidation.verify()

    expect(outcome.ok).toBe(false)
    expect(outcome.runs.map(run => run.name)).toEqual(['first', 'second'])
    expect(formatValidationFailure(outcome)).toContain('second exited with exit code 3')
  })

  it('captures stderr alongside stdout', async () => {
    const ctx = await setup({ commands: [check('noisy', 1, 'bad', 'stderr')] })

    const outcome = await ctx.editValidation.verify()

    expect(outcome.runs[0]?.output).toBe('bad')
  })

  it('rejects a command with no name or no program', async () => {
    await expect(setup({ commands: [{ name: '  ', argv: [process.execPath] }] }))
      .rejects.toThrow(/non-empty name/)
    await expect(setup({ commands: [{ name: 'empty', argv: [] }] }))
      .rejects.toThrow(/non-empty argv/)
    await expect(setup({ commands: [{ name: 'blank', argv: [''] }] }))
      .rejects.toThrow(/non-empty program/)
  })

  it('rejects a non-positive bound', async () => {
    await expect(setup({ maxOutputBytes: 0 })).rejects.toThrow(/maxOutputBytes must be a positive safe integer/)
    await expect(setup({ graceMs: -1 })).rejects.toThrow(/graceMs must be a positive safe integer/)
  })
})
