import { describe, expect, it } from 'vitest'
import { formatDuration, groupSteps, shouldRun, stepLine, summaryLine, trimOutput } from '../src/chain.ts'
import { formatGitStatus, parsePorcelainV2, quoteArg } from '../src/git.ts'
import { commitSteps, gitStatusSteps, verifySteps } from '../src/recipes.ts'

describe('chain helpers', () => {
  it('groups parallel steps with the step before them', () => {
    expect(groupSteps([{ command: 'a', parallel: true }, { command: 'b', parallel: true }, { command: 'c' }])).toEqual([[0, 1], [2]])
    expect(shouldRun(undefined, false)).toBe(true)
    expect(shouldRun('success', true)).toBe(false)
    expect(shouldRun('failure', true)).toBe(true)
    expect(shouldRun('always', true)).toBe(true)
  })

  it('keeps the head, the tail and error lines of long output and marks each gap', () => {
    const lines = Array.from({ length: 40 }, (_, index) => `line ${String(index)}`)
    lines[20] = 'Error: the middle broke'
    lines[22] = '    at run (src/a.ts:3:9)'
    const trimmed = trimOutput(`${lines.join('\n')}\n\n`, 12)
    expect(trimmed.split('\n')[0]).toBe('line 0')
    expect(trimmed).toContain('Error: the middle broke')
    expect(trimmed).toContain('at run (src/a.ts:3:9)')
    expect(trimmed).toContain('line 39')
    expect(trimmed).toMatch(/… \d+ lines not shown/)
    expect(trimOutput('short\n', 12)).toBe('short')
    const budgetSpent = Array.from({ length: 30 }, () => 'error everywhere').join('\n')
    expect(trimOutput(budgetSpent, 8).split('\n').filter(line => line === 'error everywhere')).toHaveLength(8)
  })

  it('formats durations, the summary and each step line', () => {
    expect(formatDuration(12.4)).toBe('12 ms')
    expect(formatDuration(1530)).toBe('1.5 s')
    const outcomes = [
      { index: 0, command: 'a', status: 'passed' as const, exitCode: 0, durationMs: 5, output: '' },
      { index: 1, command: 'b', status: 'failed' as const, exitCode: null, durationMs: 5, output: '' },
      { index: 2, command: 'c', status: 'skipped' as const, exitCode: null, durationMs: 0, output: '' },
    ]
    expect(summaryLine(outcomes.slice(0, 1), 5)).toBe('1 step: 1 passed, 0 failed, 0 skipped (5 ms)')
    expect(summaryLine(outcomes, 10)).toBe('3 steps: 1 passed, 1 failed, 1 skipped (10 ms)')
    expect(stepLine(outcomes[1] as never)).toBe('FAILED 2. b (5 ms)')
    expect(stepLine(outcomes[2] as never)).toBe('skipped 3. c')
  })
})

describe('git helpers', () => {
  it('quotes arguments for each shell', () => {
    expect(quoteArg('bash', 'it\'s')).toBe('\'it\'\\\'\'s\'')
    expect(quoteArg('pwsh', 'it\'s')).toBe('\'it\'\'s\'')
  })

  it('reads porcelain v2 and reports it plainly', () => {
    const status = parsePorcelainV2([
      '# branch.oid abcdef1234567',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
      '1 M. N... 100644 100644 100644 h1 h2 src/a.ts',
      '1 .D N... 100644 100644 000000 h1 h2 "odd \\"name\\".ts"',
      '1 AM N... 000000 100644 100644 h1 h2 b.ts',
      '2 R. N... 100644 100644 100644 h1 h2 R100 new.ts\told.ts',
      '2 C. N... 100644 100644 100644 h1 h2 C90 copy.ts',
      'u UU N... 100644 100644 100644 100644 h1 h2 h3 clash.ts',
      '? notes.md',
      '? "tab\\tname"',
      '! ignored.log',
      '# branch.ab nonsense',
    ].join('\n'))
    expect(status).toMatchObject({ branch: 'main', commit: 'abcdef1234567', upstream: 'origin/main', ahead: 2, behind: 1, untracked: ['notes.md', 'tab\tname'], conflicted: ['clash.ts'] })
    expect(status.unstaged).toEqual([{ path: 'odd "name".ts', change: 'deleted' }, { path: 'b.ts', change: 'modified' }])
    expect(status.staged).toContainEqual({ path: 'new.ts', change: 'renamed', from: 'old.ts' })
    expect(status.staged).toContainEqual({ path: 'copy.ts', change: 'copied' })
    const text = formatGitStatus(status, 2)
    expect(text).toContain('Branch main, tracking origin/main, 2 ahead, 1 behind')
    expect(text).toContain('Staged (4): src/a.ts (modified), b.ts (added), … 2 more')
    expect(text).toContain('Conflicts (1): clash.ts')
    expect(formatGitStatus(status, 10)).toContain('new.ts from old.ts (renamed)')
  })

  it('reports a detached or empty repository', () => {
    const detached = parsePorcelainV2('# branch.oid 1234567890\n# branch.head (detached)')
    expect(formatGitStatus(detached, 5)).toBe('Detached HEAD at 1234567, no upstream\nWorking tree clean.')
    const empty = parsePorcelainV2('# branch.oid (initial)\n# branch.head (detached)\n1 XY')
    expect(formatGitStatus(empty, 5)).toBe('Detached HEAD, no upstream\nWorking tree clean.')
  })
})

const reader = (files: Record<string, string>) => async (name: string): Promise<string | undefined> => files[name]

describe('recipes', () => {
  it('builds the status and commit steps', () => {
    expect(gitStatusSteps().map(step => step.command)).toEqual(['git status --porcelain=v2 --branch', 'git log -1 --format=%h%x09%s'])
    expect(commitSteps('pwsh', 'it\'s', []).map(step => step.command)[0]).toBe('git commit -m \'it\'\'s\'')
    expect(commitSteps('bash', 'm', ['a b.ts']).map(step => step.command)[0]).toBe('git add -- \'a b.ts\'')
  })

  it('finds checks in each manifest and picks the package manager from the lockfile', async () => {
    const scripts = JSON.stringify({ scripts: { 'check-types': 'tsc', lint: 'eslint', test: 'vitest' } })
    for (const [lock, runner] of [['pnpm-lock.yaml', 'pnpm run'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun run'], ['bun.lockb', 'bun run'], ['none', 'npm run']] as const) {
      const steps = await verifySteps(reader({ 'package.json': scripts, [lock]: '' }))
      expect(steps.map(step => step.command)).toEqual([`${runner} check-types`, `${runner} lint`, `${runner} test`])
    }
    const python = await verifySteps(reader({ 'pyproject.toml': '[tool.ruff]\n[tool.mypy]\n[tool.pytest.ini_options]' }))
    expect(python.map(step => step.command)).toEqual(['ruff check .', 'mypy .', 'python -m pytest -q'])
    expect(python.map(step => step.parallel)).toEqual([undefined, true, undefined])
    const rustGo = await verifySteps(reader({ 'Cargo.toml': '', 'go.mod': '' }))
    expect(rustGo.map(step => step.command)).toEqual(['cargo check', 'go vet ./...', 'cargo test', 'go test ./...'])
    expect(rustGo.every(step => step.run === 'always')).toBe(true)
  })

  it('names no checks for placeholder scripts, odd manifests, or nothing at all', async () => {
    expect(await verifySteps(reader({ 'package.json': JSON.stringify({ scripts: { test: 'echo "Error: no test specified"' } }) }))).toEqual([])
    expect(await verifySteps(reader({ 'package.json': '{ not json' }))).toEqual([])
    expect(await verifySteps(reader({ 'package.json': 'null' }))).toEqual([])
    expect(await verifySteps(reader({ 'package.json': JSON.stringify({ scripts: 'x' }) }))).toEqual([])
    expect(await verifySteps(reader({ 'pyproject.toml': '[project]' }))).toEqual([])
    expect(await verifySteps(reader({}))).toEqual([])
  })
})
