import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineTool } from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import * as TestImpact from '../src/index.ts'
import { defaultPytest, gitCommand, nodeRunner, parseGitLists, quote, validateTestImpactArgs } from '../src/index.ts'
import type { TestImpactArgs, TestImpactValue } from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const has = (command: string, args: string[]): boolean => spawnSync(command, args, { encoding: 'utf8' }).status === 0
const HAS_PWSH = has('pwsh', ['-NoProfile', '-Command', 'exit 0'])
const POSIX = process.platform !== 'win32'

function git(root: string, ...args: string[]): void {
  const run = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
}

async function write(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
}

/** A git repository with these files committed on `main`. */
async function repository(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-test-impact-'))
  roots.push(root)
  git(root, 'init', '-q', '-b', 'main')
  await write(root, files)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'start')
  return root
}

const NODE_PROJECT: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'demo', devDependencies: { vitest: '1' } }),
  'src/a.ts': 'export const a = 1\n',
  'src/b.ts': 'import { a } from \'./a.js\'\nexport const b = a + 1\n',
  'src/lonely.ts': 'export const lonely = 1\n',
  'tests/b.test.ts': 'import { b } from \'../src/b\'\n',
  'tests/other.test.ts': 'export {}\n',
  'packages/lib/package.json': JSON.stringify({ name: '@demo/lib', main: './dist/index.js' }),
  'packages/lib/src/index.ts': 'export const lib = 1\n',
  'packages/lib/tests/lib.test.ts': 'import { lib } from \'@demo/lib\'\n',
  'packages/broken/package.json': '{ not json',
  'packages/nameless/package.json': '{}',
}

type Answer = (args: Record<string, unknown>) => unknown

function foreground(stdout: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: 'foreground', exitCode: 0, timedOut: false, stdout: { text: stdout }, stderr: { text: '' }, ...extra }
}

/** Runs the git listing for real, part by part, and answers every other command with `runner`. */
function gitShell(root: string, runner: Answer = () => foreground('ok\n')): Answer {
  return (args) => {
    const command = args.command as string
    if (!command.startsWith('git ')) return runner(args)
    let stdout = ''
    let stderr = ''
    for (const part of command.split(' ; ')) {
      if (part.startsWith('echo ')) {
        stdout += `${part.slice(6, -1)}\n`
        continue
      }
      const run = spawnSync('git', part.split(' ').slice(1), { cwd: root, encoding: 'utf8' })
      stdout += run.stdout
      stderr += run.stderr
    }
    return foreground(stdout, { stderr: { text: stderr } })
  }
}

/** Runs every command for real with `program`. */
function realShell(root: string, program: 'bash' | 'pwsh'): Answer {
  return (args) => {
    const argv = program === 'bash' ? ['-c', args.command as string] : ['-NoProfile', '-NonInteractive', '-Command', args.command as string]
    const run = spawnSync(program, argv, { cwd: root, encoding: 'utf8' })
    return foreground(run.stdout, { exitCode: run.status, stderr: { text: run.stderr } })
  }
}

interface Shell {
  ctx: Context
  commands: string[]
}

async function setup(root: string, answer: Answer, options: { shellName?: string; config?: TestImpact.Config } = {}): Promise<Shell> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  const commands: string[] = []
  ctx.tools.register(defineTool({
    name: options.shellName ?? 'bash',
    description: 'fake shell',
    parameters: {
      command: { type: 'string', required: true },
      description: { type: 'string', required: true },
      timeoutMs: { type: 'number' },
      workdir: { type: 'string' },
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: () => [{ type: 'text', text: 'shell' }] },
    async execute(args: Record<string, unknown>) {
      commands.push(args.command as string)
      return await Promise.resolve(answer(args)) as never
    },
  }))
  await ctx.plugin(TestImpact, options.config ?? {})
  return { ctx, commands }
}

let counter = 0
interface Result {
  isError: boolean | undefined
  text: string
  value: TestImpactValue
}

async function impact(shell: Shell, args: TestImpactArgs = {}): Promise<Result> {
  const result = await shell.ctx.tools.execute({
    callId: ToolCallId(`impact-${String(++counter)}`), name: 'test_impact', arguments: args, signal: new AbortController().signal,
  })
  return {
    isError: result.isError,
    text: result.content.map(block => (block.type === 'text' ? block.text : '')).join(''),
    value: (result as unknown as { value: TestImpactValue }).value,
  }
}

describe('helpers', () => {
  it('validates the arguments', () => {
    const ok: TestImpactArgs = { base: 'origin/main~2', run: false, command: 'npx vitest run', timeoutMs: 10 }
    expect(() => { validateTestImpactArgs(ok, 100) }).not.toThrow()
    expect(() => { validateTestImpactArgs({ base: '-x' }, 100) }).toThrow('base must be')
    expect(() => { validateTestImpactArgs({ base: 3 } as unknown as TestImpactArgs, 100) }).toThrow('base must be')
    expect(() => { validateTestImpactArgs({ files: 'a' } as unknown as TestImpactArgs, 100) }).toThrow('files must be')
    expect(() => { validateTestImpactArgs({ files: [''] }, 100) }).toThrow('files must be')
    expect(() => { validateTestImpactArgs({ files: ['a'], base: 'main' }, 100) }).toThrow('not both')
    expect(() => { validateTestImpactArgs({ run: 'yes' } as unknown as TestImpactArgs, 100) }).toThrow('run must be')
    expect(() => { validateTestImpactArgs({ command: ' ' }, 100) }).toThrow('command must be')
    expect(() => { validateTestImpactArgs({ timeoutMs: 101 }, 100) }).toThrow('from 1 to 100')
    expect(() => { validateTestImpactArgs({ timeoutMs: 1.5 }, 100) }).toThrow('from 1 to 100')
  })

  it('builds and reads the git listing, and quotes words for each shell', () => {
    expect(gitCommand(undefined, 'M')).toContain('diff --name-only --no-renames --relative HEAD ; echo \'M\' ;')
    expect(gitCommand('main', 'M')).toContain('--relative --merge-base main ;')
    expect(parseGitLists('a.ts\r\n"t\\u00e9st.ts"\nM\nb.ts\nM\n"bad\\q"\n\n', 'M')).toEqual({ changed: ['a.ts', 'tést.ts'], untracked: ['b.ts'], all: ['"bad\\q"'] })
    expect(parseGitLists('nothing', 'M')).toBeUndefined()
    expect(quote('bash', 'it\'s')).toBe('\'it\'\\\'\'s\'')
    expect(quote('pwsh', 'it\'s')).toBe('\'it\'\'s\'')
    expect(defaultPytest('win32')).toBe('python -m pytest')
    expect(defaultPytest('linux')).toBe('python3 -m pytest')
    expect(nodeRunner(undefined)).toBe('node --test')
    expect(nodeRunner({ dependencies: { jest: '1' } })).toBe('npx jest')
    expect(nodeRunner({ devDependencies: { mocha: '1' } })).toBe('npx mocha')
    expect(nodeRunner({ devDependencies: { vitest: '1' } })).toBe('npx vitest run')
  })
})

describe('test_impact', { timeout: 60_000 }, () => {
  it('adds its prompt section and runs only the tests that reach the changed files', async () => {
    const root = await repository(NODE_PROJECT)
    const shell = await setup(root, gitShell(root, () => foreground('\u001B[32m✓\u001B[0m tests/b.test.ts\n\n')))
    const section = (await shell.ctx.systemPrompt.assemble()).sections.find(entry => entry.name === 'tool:test_impact')?.text
    expect(section).toContain('## test_impact')

    const none = await impact(shell)
    expect(none.value).toEqual({ status: 'no-changes', changed: 0, tests: 0, text: 'test_impact: no changed files (uncommitted, against HEAD); nothing to run.' })

    await write(root, { 'src/a.ts': 'export const a = 2\n', 'src/lonely.ts': 'export const lonely = 2\n', 'notes.txt': 'new' })
    const result = await impact(shell)
    expect(result.value.status, result.text).toBe('passed')
    expect(result.text).toBe([
      'test_impact: 3 changed files (uncommitted, against HEAD); 1 of 3 test files depend on them.',
      '',
      'Test files that depend on the changes:',
      '- tests/b.test.ts: via src/b.ts → src/a.ts',
      '',
      'No test file imports: notes.txt, src/lonely.ts.',
      '',
      'Ran `npx vitest run \'tests/b.test.ts\'`: it exited with code 0.',
      'Last 1 line of its output:',
      '~~~text',
      '✓ tests/b.test.ts',
      '~~~',
    ].join('\n'))
    expect(shell.commands.at(-1)).toBe('npx vitest run \'tests/b.test.ts\'')

    const listed = await impact(shell, { run: false })
    expect(listed.value.status).toBe('listed')
    expect(listed.text).not.toContain('Ran ')
  })

  it('follows workspace packages, counts untracked files, and says when a shared file changed', async () => {
    const root = await repository(NODE_PROJECT)
    const shell = await setup(root, gitShell(root, () => foreground('')), { config: { nodeCommand: 'pnpm vitest run' } })
    await write(root, { 'packages/lib/src/index.ts': 'export const lib = 2\n', 'packages/lib/src/new.test.ts': 'export {}\n', 'package.json': '{}' })
    await unlink(join(root, 'packages/nameless/package.json'))
    await unlink(join(root, 'src/lonely.ts'))
    const result = await impact(shell)
    expect(result.value).toMatchObject({ status: 'passed', changed: 5, tests: 2 })
    expect(result.text).toContain('- packages/lib/src/new.test.ts: changed\n- packages/lib/tests/lib.test.ts: imports packages/lib/src/index.ts')
    expect(result.text).toContain('No test file imports: src/lonely.ts.\n\npackage.json, packages/nameless/package.json changed; any test can depend on them, so run')
    expect(result.text).toContain('Ran `pnpm vitest run \'packages/lib/src/new.test.ts\' \'packages/lib/tests/lib.test.ts\'`: it exited with code 0.')
    expect(result.text).not.toContain('Last ')
  })

  it('compares with a base branch, runs a deleted module\'s importers, and reports a failing run with its output', async () => {
    const root = await repository(NODE_PROJECT)
    git(root, 'checkout', '-q', '-b', 'feature')
    await unlink(join(root, 'src/a.ts'))
    git(root, 'commit', '-qam', 'drop a')
    const lines = Array.from({ length: 50 }, (_, index) => `line ${String(index)}`).join('\n')
    const shell = await setup(root, gitShell(root, () => foreground(lines, {
      exitCode: 1, stderr: { text: 'FAIL' }, stdout: { text: lines, spillPath: '/tmp/out.txt' },
    })), { config: { outputLines: 2 } })
    const result = await impact(shell, { base: 'main', timeoutMs: 5000 })
    expect(result.value.status).toBe('failed')
    expect(result.text).toContain('test_impact: 1 changed file (since main, with uncommitted ones); 1 of 3 test files depend on them.')
    expect(result.text).toContain('- tests/b.test.ts: via src/b.ts → src/a.ts')
    expect(result.text).toContain('it exited with code 1.\nLast 2 lines of its output:\n~~~text\nline 49\nFAIL\n~~~\nFull output: /tmp/out.txt')

    const bad = await impact(shell, { base: 'no-such-branch' })
    expect(bad.isError).toBe(true)
    expect(bad.text).toContain('git could not compare with no-such-branch')
  })

  it('takes the changed files as given, and stops before running too many tests', async () => {
    const root = await repository(NODE_PROJECT)
    const shell = await setup(root, gitShell(root), { config: { maxTests: 1 } })
    const result = await impact(shell, { files: ['./src/b.ts', 'packages\\lib\\src\\index.ts'] })
    expect(result.value).toMatchObject({ status: 'too-many', changed: 2, tests: 2 })
    expect(result.text).toContain('2 changed files (as given)')
    expect(result.text).toContain('- packages/lib/tests/lib.test.ts: imports packages/lib/src/index.ts\n- … and 1 more test file')
    expect(result.text).toContain('That is more than 1 test files, so none were run')
    expect(shell.commands).toHaveLength(1)
  })

  it('runs Python tests, conftest changes, and each language with its own runner', async () => {
    const root = await repository({
      ...NODE_PROJECT,
      'pkg/__init__.py': '',
      'pkg/mod.py': 'X = 1\n',
      'tests/test_mod.py': 'from pkg import mod\n',
      'tests/conftest.py': '',
      'tests/test_plain.py': '',
      'tests/fixtures.test.ts': 'readFileSync("data.json")\n',
    })
    const shell = await setup(root, gitShell(root, args => foreground('', { exitCode: String(args.command).startsWith('py') ? 0 : 2, timedOut: !String(args.command).startsWith('py') })), {
      config: { pythonCommand: 'py -m pytest', maxFiles: 50 },
    })
    await write(root, { 'pkg/mod.py': 'X = 2\n', 'tests/conftest.py': '# changed\n', 'data.json': '{}', 'pyproject.toml': '' })
    const result = await impact(shell)
    expect(result.value.status).toBe('failed')
    expect(result.text).toContain('- tests/fixtures.test.ts: names data.json')
    expect(result.text).toContain('pyproject.toml changed; any test can depend on it,')
    expect(result.text).toContain('- tests/test_mod.py: imports pkg/mod.py')
    expect(result.text).toContain('- tests/test_plain.py: under the changed tests/conftest.py')
    expect(result.text).toContain('Ran `npx vitest run \'tests/fixtures.test.ts\'`: it timed out; pass a longer timeoutMs.')
    expect(result.text).toContain('Ran `py -m pytest \'tests/test_mod.py\' \'tests/test_plain.py\'`: it exited with code 0.')
    expect(result.text.indexOf('npx vitest')).toBeLessThan(result.text.indexOf('py -m pytest'))

    const custom = await impact(shell, { command: 'py -m pytest -x' })
    expect(custom.text).toContain('Ran `py -m pytest -x \'tests/fixtures.test.ts\'`')
  })

  it('says when no test depends on the changes, when it read only part of the workspace, and a long chain', async () => {
    const chain: Record<string, string> = { 'm0.ts': '' }
    for (let index = 1; index <= 6; index++) chain[`m${String(index)}.ts`] = `import './m${String(index - 1)}'\n`
    chain['far.test.ts'] = 'import \'./m6\'\n'
    for (let index = 0; index < 22; index++) chain[`lone${String(index)}.ts`] = ''
    const root = await repository(chain)
    const shell = await setup(root, gitShell(root, () => ({ kind: 'background', jobId: 'job-7' })), { config: { maxFiles: 100 } })
    await write(root, { 'm0.ts': '// x\n' })
    const far = await impact(shell)
    expect(far.text).toContain('- far.test.ts: via m6.ts → m5.ts → … → m0.ts')
    expect(far.text).toContain('`node --test \'far.test.ts\'` moved to the background as job job-7; read it with job_output when it ends.')
    expect(far.value.status).toBe('failed')

    await write(root, Object.fromEntries(Array.from({ length: 22 }, (_, index) => [`lone${String(index)}.ts`, '// x\n'])))
    const lonely = await impact(shell, { files: Array.from({ length: 22 }, (_, index) => `lone${String(index)}.ts`) })
    expect(lonely.value.status).toBe('no-tests')
    expect(lonely.text).toContain('lone7.ts, and 2 more.')

    const small = await setup(root, gitShell(root), { config: { maxFiles: 2 } })
    const part = await impact(small, { files: ['m0.ts'] })
    expect(part.text).toContain('Read only the first 2 code files of 30; tests beyond them are missing.')
  })

  it('reports a shell that fails, moves to the background, or is not in a git repository', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-test-impact-'))
    roots.push(root)
    const outside = await setup(root, gitShell(root))
    const notGit = await impact(outside)
    expect(notGit.isError).toBe(true)
    expect(notGit.text).toContain('the workspace is not a git repository')

    const throwing = await setup(root, () => { throw new Error('denied') })
    expect((await impact(throwing)).text).toContain('could not list the changed files: ')
    const background = await setup(root, () => ({ kind: 'background', jobId: 'job-1' }))
    expect((await impact(background)).text).toContain('it moved to the background as job job-1')
    const garbled = await setup(root, () => foreground('no markers', { stderr: { text: 'one\ntwo' } }))
    expect((await impact(garbled)).text).toContain('could not list the changed files with git (one\ntwo). Is the workspace a git repository?')

    const repo = await repository(NODE_PROJECT)
    await write(repo, { 'src/b.ts': '// b\n' })
    const failing = await setup(repo, gitShell(repo, () => { throw new Error('not allowed') }))
    const result = await impact(failing)
    expect(result.value.status).toBe('failed')
    expect(result.text).toContain('Did not run `npx vitest run \'tests/b.test.ts\'`: ')
  })

  it('says when git cannot compare with HEAD in a repository with no commit', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-test-impact-'))
    roots.push(root)
    git(root, 'init', '-q')
    const shell = await setup(root, gitShell(root))
    const result = await impact(shell)
    expect(result.isError).toBe(true)
    expect(result.text).toContain('git could not compare with HEAD: ')
  })

  it('describes its call', async () => {
    const root = await repository({ 'a.ts': '' })
    const shell = await setup(root, gitShell(root))
    const tool = shell.ctx.tools.get('test_impact')
    const present = (args: TestImpactArgs): unknown => tool?.presentCall?.(args)
    expect(present({})).toMatchObject({ title: 'test_impact: uncommitted changes' })
    expect(present({ base: 'main', run: false })).toMatchObject({ title: 'test_impact: changes since main (list only)' })
    expect(present({ files: ['a.ts'] })).toMatchObject({ title: 'test_impact: 1 file' })
  })

  it.skipIf(!POSIX)('works end to end through bash with node --test', async () => {
    const root = await repository({
      'src/sum.mjs': 'export const sum = (a, b) => a + b\n',
      'src/sum.test.mjs': 'import test from \'node:test\'\nimport assert from \'node:assert\'\nimport { sum } from \'./sum.mjs\'\ntest(\'sum\', () => assert.equal(sum(1, 2), 3))\n',
    })
    const shell = await setup(root, realShell(root, 'bash'))
    await write(root, { 'src/sum.mjs': 'export const sum = (a, b) => a - b\n' })
    const result = await impact(shell)
    expect(result.value.status, result.text).toBe('failed')
    expect(result.text).toContain('- src/sum.test.mjs: imports src/sum.mjs')
    expect(result.text).toContain('Ran `node --test \'src/sum.test.mjs\'`: it exited with code 1.')
  })

  it.skipIf(!HAS_PWSH)('lists the changes through pwsh', async () => {
    const root = await repository(NODE_PROJECT)
    const shell = await setup(root, realShell(root, 'pwsh'), { shellName: 'pwsh' })
    await write(root, { 'src/a.ts': 'export const a = 3\n' })
    const result = await impact(shell, { run: false })
    expect(result.value.status, result.text).toBe('listed')
    expect(result.text).toContain('- tests/b.test.ts: via src/b.ts → src/a.ts')
  })
})
