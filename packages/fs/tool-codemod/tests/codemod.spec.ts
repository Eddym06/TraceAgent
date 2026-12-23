import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import EditValidation from '@eddym06/traceagent-edit-validation'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import { ToolCallId } from '@eddym06/traceagent-llm'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import * as Codemod from '../src/index.ts'
import type { CodemodValue, RegexStep } from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

/** A workspace holding `files`, path to content. */
async function workspace(files: Record<string, string | Uint8Array>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-codemod-test-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  return root
}

async function setup(root: string, config: Codemod.Config = {}, validation?: Record<string, unknown>): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety, { root })
  await ctx.plugin(EditValidation, validation)
  await ctx.plugin(Codemod, config)
  return ctx
}

let calls = 0
async function call(ctx: Context, args: Record<string, unknown>, signal = new AbortController().signal): Promise<ToolExecutionResult> {
  calls += 1
  return await ctx.tools.execute({ callId: ToolCallId(`codemod-${String(calls)}`), name: 'codemod', arguments: args, signal })
}

function value(result: ToolExecutionResult): CodemodValue {
  if (result.isError) throw new Error(result.error?.message)
  return result.value as unknown as CodemodValue
}

const read = (root: string, path: string): Promise<string> => readFile(join(root, path), 'utf8')

const STEPS = [
  { pattern: 'fetch($U)', rewrite: 'request($U)', lang: 'ts' },
  { find: '\\boldName\\b', replace: 'newName' },
  { pattern: 'request($U)', rewrite: 'request($U, opts)', lang: 'ts' },
]

describe('codemod tool', { timeout: 60_000 }, () => {
  it('previews a sequence of steps, then applies exactly that preview', async () => {
    const root = await workspace({
      'src/a.ts': 'const oldName = fetch(url)\n// fetch(comment)\n',
      'src/b.ts': 'export const b = 1\n',
      'src/c.js': 'fetch(js)\nconst oldName = 2\n',
      'src/skip/d.ts': 'fetch(ignored)\n',
      '.ignore': 'src/skip/\n',
    })
    const ctx = await setup(root)
    const section = (await ctx.systemPrompt.assemble()).sections.find(entry => entry.name === 'tool:codemod')
    expect(section?.text.startsWith('## codemod\nUse codemod for one change across many files')).toBe(true)

    const preview = value(await call(ctx, { steps: STEPS, paths: ['src'] }))
    expect(preview.mode).toBe('preview')
    expect(preview.changedFiles).toBe(2)
    expect(preview.previewId).toMatch(/^[0-9a-f]{16}$/)
    expect(preview.text).toContain('codemod preview: the 3 steps would change 2 of 3 searched files. Nothing was written.')
    expect(preview.text).toContain('1. ast `fetch($U)` → `request($U)` (ts): 1 change in 1 file')
    expect(preview.text).toContain('2. regex /\\boldName\\b/ → `newName`: 2 changes in 2 files')
    expect(preview.text).toContain('3. ast `request($U)` → `request($U, opts)` (ts): 1 change in 1 file')
    expect(preview.text).toContain('- src/a.ts: 3 changes, +0 lines')
    expect(preview.text).toContain('+const newName = request(url, opts)')
    expect(preview.text).toContain(`apply: "${String(preview.previewId)}"`)
    expect(await read(root, 'src/a.ts')).toBe('const oldName = fetch(url)\n// fetch(comment)\n')

    const applied = value(await call(ctx, { steps: STEPS, paths: ['src'], apply: preview.previewId }))
    expect(applied).toMatchObject({ mode: 'apply', changedFiles: 2 })
    expect(applied.previewId).toBeUndefined()
    expect(applied.text.split('\n')[0]).toBe('codemod applied: the 3 steps changed 2 files.')
    expect(await read(root, 'src/a.ts')).toBe('const newName = request(url, opts)\n// fetch(comment)\n')
    expect(await read(root, 'src/c.js')).toBe('fetch(js)\nconst newName = 2\n')
    expect(await read(root, 'src/skip/d.ts')).toBe('fetch(ignored)\n')
  })

  it('previews again instead of applying when a file changed since the preview', async () => {
    const root = await workspace({ 'a.ts': 'fetch(one)\n' })
    const ctx = await setup(root)
    const steps = [STEPS[0]]
    const first = value(await call(ctx, { steps, paths: ['.'], globs: ['*.ts'] }))
    expect(first.text.split('\n')[0]).toBe('codemod preview: the step would change 1 of 1 searched file. Nothing was written.')
    await writeFile(join(root, 'a.ts'), 'fetch(two)\n')
    const second = value(await call(ctx, { steps, paths: ['.'], globs: ['*.ts'], apply: first.previewId }))
    expect(second.mode).toBe('preview')
    expect(second.previewId).not.toBe(first.previewId)
    expect(second.text.startsWith(`The files or the arguments changed since preview "${String(first.previewId)}", so nothing was applied.`)).toBe(true)
    expect(await read(root, 'a.ts')).toBe('fetch(two)\n')
  })

  it('reports a codemod that changes nothing, and skipped files', async () => {
    const root = await workspace({
      'a.ts': 'const x = 1\n',
      'big.ts': `${'x'.repeat(80)}\n`,
      'bin.dat': new Uint8Array([0xff, 0xfe, 0x00]),
      'nul.txt': 'a\0b',
    })
    const ctx = await setup(root, { maxFileBytes: 40 })
    const none = value(await call(ctx, { steps: [{ find: 'nothing', replace: 'x', flags: 'i' }, STEPS[0]], paths: ['.'] }))
    expect(none).toEqual({
      mode: 'preview',
      changedFiles: 0,
      text: [
        'codemod: the 2 steps changed nothing in 4 searched files; nothing was written.',
        '',
        'Steps:',
        '1. regex /nothing/i → `x`: 0 changes in 0 files',
        '2. ast `fetch($U)` → `request($U)` (ts): 0 changes in 0 files',
        '',
        'Skipped: 1 file over the size limit; 2 files that are not UTF-8 text (regex steps only).',
      ].join('\n'),
    })
    const empty = value(await call(ctx, { steps: [STEPS[1]], paths: ['.'], globs: ['*.none'] }))
    expect(empty.text.split('\n')[0]).toBe('codemod: the step changed nothing in 0 searched files; nothing was written.')
  })

  it('skips an ast-grep match in a file over the size limit', async () => {
    const root = await workspace({ 'a.ts': `fetch(${'x'.repeat(60)})\n`, 'b.ts': 'fetch(y)\n' })
    const ctx = await setup(root, { maxFileBytes: 40 })
    const result = value(await call(ctx, { steps: [STEPS[0]], paths: ['.'] }))
    expect(result.changedFiles).toBe(1)
    expect(result.text).toContain('Skipped: 1 file over the size limit.')
  })

  it('splits a regex step into several worker runs', async () => {
    const files: Record<string, string> = {}
    for (let index = 0; index < 35; index++) files[`f${String(index)}.txt`] = 'old\n'
    const root = await workspace(files)
    const ctx = await setup(root, { maxFileBytes: 4 })
    const result = value(await call(ctx, { steps: [{ find: 'old', replace: 'new' }], paths: ['.'] }))
    expect(result.changedFiles).toBe(35)
    expect(result.text).toContain('- … and 5 more files')
  })

  it('drops a file that a later step turns back to how it was', async () => {
    const root = await workspace({ 'x.txt': 'a\n', 'y.txt': 'c\n' })
    const ctx = await setup(root)
    const steps = [{ find: 'a', replace: 'b' }, { find: 'b', replace: 'a' }, { find: 'c', replace: 'd' }]
    const result = value(await call(ctx, { steps, paths: ['.'] }))
    expect(result.changedFiles).toBe(1)
    expect(result.text).toContain('2. regex /b/ → `a`: 1 change in 1 file')
    expect(result.text).toContain('- y.txt: 1 change, +0 lines')
    expect(result.text).not.toContain('- x.txt')
    const same = value(await call(ctx, { steps: [{ find: 'a', replace: 'a' }], paths: ['.'] }))
    expect(same.changedFiles).toBe(0)
    expect(same.text.split('\n')[0]).toBe('codemod: the step changed nothing in 2 searched files; nothing was written.')
  })

  it('restores every file when the validation fails', async () => {
    const root = await workspace({ 'a.ts': 'fetch(one)\n' })
    const ctx = await setup(root, {}, {
      commands: [{ name: 'reject', argv: [process.execPath, '-e', 'process.exit(1)'] }],
    })
    const preview = await call(ctx, { steps: [STEPS[0]], paths: ['a.ts'] })
    expect(preview.isError).toBe(true)
    expect(preview.error?.message).toMatch(/validation failed: reject exited with exit code 1/)
    expect(await read(root, 'a.ts')).toBe('fetch(one)\n')
  })

  it('stops plans that are too large or broken', async () => {
    const root = await workspace({ 'a.ts': 'fetch(a)\n', 'b.ts': 'fetch(b)\n' })
    const ctx = await setup(root, { maxFiles: 1 })
    expect((await call(ctx, { steps: [STEPS[0]], paths: ['.'] })).error?.message)
      .toBe('codemod: the paths and globs select 2 files, over the 1-file limit; narrow them')
    const changed = await setup(root, { maxChangedFiles: 1 })
    expect((await call(changed, { steps: [STEPS[0]], paths: ['.'] })).error?.message)
      .toBe('codemod: the steps change more than 1 file; narrow the paths, the globs, or the steps')
    const output = await setup(root, { maxOutputBytes: 10 })
    expect((await call(output, { steps: [STEPS[0]], paths: ['.'] })).error?.message)
      .toMatch(/^codemod: ripgrep printed more than 10 bytes/)
    expect((await call(changed, { steps: [{ pattern: 'x', rewrite: 'y', lang: 'no-such-lang' }], paths: ['.'] })).error?.message)
      .toMatch(/^codemod: ast-grep failed with exit code \d+: /)
    expect((await call(changed, { steps: [STEPS[1]], paths: ['.'], globs: ['{'] })).error?.message)
      .toMatch(/^codemod: ripgrep failed with exit code 2: /)
    expect((await call(changed, { steps: [STEPS[1]], paths: ['..'] })).error?.message).toMatch(/^codemod: path is outside the workspace: /)
    expect((await call(changed, { steps: [STEPS[1]], paths: ['missing'] })).error?.message).toMatch(/^codemod: path does not exist: /)
  })

  it('stops a regex that runs too long, and a cancelled call', async () => {
    const root = await workspace({ 'a.txt': `${'a'.repeat(40)}!` })
    const ctx = await setup(root, { regexTimeoutMs: 200 })
    const slow = { steps: [{ find: '(a+)+$', replace: 'x' }], paths: ['.'] }
    expect((await call(ctx, slow)).error?.message).toBe('codemod: the regex /(a+)+$/ ran past 200 ms; it may backtrack without end, so write it more narrowly')
    const patient = await setup(root, { regexTimeoutMs: 60_000 })
    const controller = new AbortController()
    setTimeout(() => {
      controller.abort()
    }, 300)
    expect((await call(patient, slow, controller.signal)).isError).toBe(true)
  })

  it('stops a regex step whose call is cancelled while it runs', async () => {
    // Called directly, so the abort always lands while the worker runs, however slow the machine is.
    const controller = new AbortController()
    const step: RegexStep = { kind: 'regex', find: '(a+)+$', replace: 'x', flags: '' }
    const pending = Codemod.runRegexStep(step, [{ key: 'a', text: `${'a'.repeat(40)}!` }], 60_000, controller.signal)
    setTimeout(() => {
      controller.abort()
    }, 50)
    await expect(pending).rejects.toThrow('codemod was cancelled')
  })

  it('does not start a regex step whose call was cancelled before it', async () => {
    const step: RegexStep = { kind: 'regex', find: '(a+)+$', replace: 'x', flags: '' }
    await expect(Codemod.runRegexStep(step, [{ key: 'a', text: `${'a'.repeat(40)}!` }], 60_000, AbortSignal.abort()))
      .rejects.toThrow('codemod was cancelled')
  })

  it('refuses a file that changed between the ast-grep run and the read', async () => {
    const root = await workspace({ 'a.ts': 'fetch(one)\n' })
    const ctx = await setup(root)
    const readBytes = ctx.fs.readBytes.bind(ctx.fs)
    ctx.fs.readBytes = async (...args: Parameters<typeof readBytes>) => {
      const bytes = await readBytes(...args)
      return new TextEncoder().encode(new TextDecoder().decode(bytes).replace('one', 'two'))
    }
    expect((await call(ctx, { steps: [STEPS[0]], paths: ['.'] })).error?.message)
      .toBe('codemod: a.ts changed while the codemod was planned; run it again')
  })

  it('leaves out files the filesystem does not show as plain files in the workspace', async () => {
    const root = await workspace({ 'a.txt': 'old', 'b.txt': 'old', 'c.txt': 'old' })
    const ctx = await setup(root)
    const stat = ctx.fs.stat.bind(ctx.fs)
    const contains = ctx.fs.contains.bind(ctx.fs)
    ctx.fs.stat = async (target, signal) => {
      const info = await stat(target, signal)
      if (target.displayPath.endsWith('a.txt')) return undefined
      if (info !== undefined && target.displayPath.endsWith('b.txt')) return { version: info.version, type: info.type }
      return info
    }
    ctx.fs.contains = (parent, child) => !child.displayPath.endsWith('c.txt') && contains(parent, child)
    const result = value(await call(ctx, { steps: [{ find: 'old', replace: 'new' }], paths: ['.'] }))
    expect(result.changedFiles).toBe(1)
    expect(result.text).toContain('- b.txt: 1 change')
    ctx.fs.processPathFromHostPath = () => undefined
    expect((await call(ctx, { steps: [STEPS[1]], paths: ['.'] })).error?.message)
      .toBe('codemod requires a filesystem whose execution world is readable by the harness host')
  })

  it('reads every way a helper process can end', async () => {
    const root = await workspace({ 'a.ts': 'x\n' })
    const ctx = await setup(root)
    interface Output { text: string; lossy: boolean }
    const answers: Array<{ exitCode: number; stdout?: Output; stderr?: Output; abort?: boolean }> = []
    const controller = new AbortController()
    ctx.subprocess.spawn = (() => {
      const answer = answers.shift() as (typeof answers)[number]
      if (answer.abort === true) controller.abort()
      const stream = (output: Output | undefined) => output === undefined ? undefined : { readFrom: () => output }
      return {
        done: Promise.resolve({ exitCode: answer.exitCode }),
        collected: { stdout: stream(answer.stdout), stderr: stream(answer.stderr) },
      }
    }) as never
    const run = async (): Promise<string | undefined> =>
      (await call(ctx, { steps: [STEPS[1]], paths: ['.'] }, controller.signal)).error?.message
    answers.push({ exitCode: 2 })
    expect(await run()).toBe('codemod: ripgrep failed with exit code 2: it printed nothing')
    answers.push({ exitCode: 2, stdout: { text: ' out ', lossy: false }, stderr: { text: ' ', lossy: false } })
    expect(await run()).toBe('codemod: ripgrep failed with exit code 2: out')
    answers.push({ exitCode: 0 })
    expect(await run()).toBe('codemod: ripgrep gave no output stream')
    answers.push({ exitCode: 0, abort: true })
    expect(await run()).toBe('codemod was cancelled')
  })

  it('checks its arguments and draws its call card', async () => {
    const root = await workspace({ 'a.ts': 'x\n' })
    const ctx = await setup(root)
    const error = async (args: Record<string, unknown>): Promise<string | undefined> => (await call(ctx, args)).error?.message
    expect(await error({ steps: [STEPS[1]], paths: [] })).toBe('codemod: paths must be a non-empty list of workspace paths')
    expect(await error({ steps: [STEPS[1]], paths: ['.'], globs: [''] })).toBe('codemod: globs must be a list of non-empty glob patterns')
    expect(await error({ steps: [STEPS[1]], paths: ['.'], apply: '' })).toBe('codemod: apply must be the preview id from an earlier codemod call')
    const tool = ctx.tools.get('codemod')
    expect(tool?.presentCall?.({ steps: STEPS, paths: ['src'] })).toEqual({
      card: 'generic', kind: 'edit', title: 'Preview codemod: 3 steps', locations: [{ path: 'src' }],
    })
    expect(tool?.presentCall?.({ steps: [STEPS[1]], paths: ['a', 'b'], apply: 'id' })).toEqual({
      card: 'generic', kind: 'edit', title: 'Codemod: 1 step', locations: [{ path: 'a' }, { path: 'b' }],
    })
    expect(tool?.presentCall?.({ steps: 'x', paths: 'y' })).toBeUndefined()
    expect(() => Codemod.validateArgs({ steps: [], paths: ['a'], apply: 5 as never })).toThrow('codemod: apply must be the preview id')
  })
})

describe('codemod steps', () => {
  it('checks each step', () => {
    const error = (steps: unknown): string => {
      try {
        Codemod.parseSteps(steps)
      } catch (caught: unknown) {
        return (caught as Error).message
      }
      return 'no error'
    }
    expect(error([])).toBe('codemod: steps must be a non-empty list')
    expect(error('x')).toBe('codemod: steps must be a non-empty list')
    expect(error(Array.from({ length: Codemod.MAX_STEPS + 1 }, () => STEPS[1]))).toBe('codemod: at most 20 steps per call')
    expect(error([null])).toBe('codemod: step 1 must be an object')
    expect(error([[]])).toBe('codemod: step 1 must be an object')
    expect(error([{}])).toBe('codemod: step 1 needs either pattern, rewrite, and lang, or find and replace')
    expect(error([{ pattern: 'a', find: 'b' }])).toBe('codemod: step 1 needs either pattern, rewrite, and lang, or find and replace')
    expect(error([{ pattern: ' ', rewrite: '', lang: 'ts' }])).toBe('codemod: step 1: pattern must be a non-empty string')
    expect(error([{ pattern: 'a', rewrite: 1, lang: 'ts' }])).toBe('codemod: step 1: rewrite must be a string')
    expect(error([{ pattern: 'a', rewrite: '' }])).toBe('codemod: step 1: lang must be a non-empty string')
    expect(error([{ find: '', replace: '' }])).toBe('codemod: step 1: find must be a non-empty string')
    expect(error([{ find: 'a' }])).toBe('codemod: step 1: replace must be a string')
    expect(error([{ find: 'a', replace: '', flags: 'g' }])).toBe('codemod: step 1: flags may hold only i, m, s, and u, each once')
    expect(error([{ find: 'a', replace: '', flags: 'ii' }])).toBe('codemod: step 1: flags may hold only i, m, s, and u, each once')
    expect(error([{ find: 'a', replace: '', flags: 3 }])).toBe('codemod: step 1: flags may hold only i, m, s, and u, each once')
    expect(error([{ find: '(', replace: '' }])).toMatch(/^codemod: step 1: Invalid regular expression/)
    expect(Codemod.parseSteps([{ pattern: 'a', rewrite: '', lang: 'ts' }, { find: 'a', replace: 'b', flags: 'mi' }])).toEqual([
      { kind: 'ast', pattern: 'a', rewrite: '', lang: 'ts' },
      { kind: 'regex', find: 'a', replace: 'b', flags: 'mi' },
    ])
  })

  it('reports a worker that fails', async () => {
    const step: RegexStep = { kind: 'regex', find: '(', replace: '', flags: '' }
    await expect(Codemod.runRegexStep(step, [{ key: 'a', text: 'a' }], 5000, new AbortController().signal))
      .rejects.toThrow(/^codemod: the regex step failed: Invalid regular expression/)
  })

  it('ties a preview id to the steps, the arguments, and the file contents', () => {
    const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
    const basis = { steps: Codemod.parseSteps([STEPS[1]]), paths: ['.'], globs: [], files: [{ path: 'a', before: bytes('a'), after: bytes('b') }] }
    const id = Codemod.previewId(basis)
    expect(id).toBe(Codemod.previewId({ ...basis }))
    expect(Codemod.previewId({ ...basis, globs: ['*.ts'] })).not.toBe(id)
    expect(Codemod.previewId({ ...basis, files: [{ path: 'a', before: bytes('a'), after: bytes('c') }] })).not.toBe(id)
  })

  it('formats plans and paths', () => {
    const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
    const steps = Codemod.parseSteps([STEPS[1]])
    const text = Codemod.formatPlan({
      searched: 1,
      stats: [{ changes: 1, files: 1 }],
      tooLarge: 2,
      notText: 1,
      changed: [{ path: 'a.ts', rewrites: 1, before: bytes('a\nb\n'), after: bytes('a\n') }],
    }, steps, 'apply')
    expect(text).toBe([
      'codemod applied: the step changed 1 file.',
      '',
      'Steps:',
      '1. regex /\\boldName\\b/ → `newName`: 1 change in 1 file',
      '',
      'Files:',
      '- a.ts: 1 change, -1 line',
      '',
      'Skipped: 2 files over the size limit; 1 file that is not UTF-8 text (regex steps only).',
    ].join('\n'))
    expect(Codemod.relativeTo('/ws/', '/ws/src/a.ts')).toBe('src/a.ts')
    expect(Codemod.relativeTo('C:\\ws', 'C:\\ws\\a.ts')).toBe('a.ts')
    expect(Codemod.relativeTo('/ws', '/other/a.ts')).toBe('/other/a.ts')
  })
})
