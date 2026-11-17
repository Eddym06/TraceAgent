import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { cssIssues, resetPythonDetection, syntaxIssues } from '../src/parsers.ts'
import type { Runner } from '../src/types.ts'

const run: Runner = (argv, timeoutMs) => {
  const result = spawnSync(argv[0] as string, argv.slice(1), { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'] })
  return Promise.resolve(result.error === undefined ? { exitCode: result.status, stdout: result.stdout, stderr: result.stderr } : undefined)
}

const hasPython = ['python3', 'python'].some(command => spawnSync(command, ['-I', '-c', 'print(1)'], { stdio: 'ignore' }).status === 0)

describe('YAML and TOML', () => {
  it('accepts valid documents and locates a YAML error', async () => {
    expect(await syntaxIssues('/w/a.yml', 'a: 1\nb:\n  - x\n')).toEqual([])
    const bad = await syntaxIssues('/w/a.yaml', 'a: 1\nb: [x, y\nc: 2\n')
    expect(bad).toHaveLength(1)
    expect(bad[0]?.line).toBeGreaterThanOrEqual(2)
    expect(bad[0]?.message).toMatch(/^syntax: /)
  })

  it('does not report the custom tags a loader resolves, such as !!js in cordis.yml', async () => {
    expect(await syntaxIssues('/w/cordis.yml', 'config:\n  root: !!js process.cwd()\n')).toEqual([])
  })

  it('accepts valid TOML and locates a TOML error', async () => {
    expect(await syntaxIssues('/w/a.toml', '[a]\nb = 1\n')).toEqual([])
    const bad = await syntaxIssues('/w/a.toml', '[a]\nb = \n')
    expect(bad).toHaveLength(1)
    expect(bad[0]?.line).toBe(2)
  })
})

describe('JSON dialects', () => {
  it('accepts comments in tsconfig and .jsonc but reports a real error there', async () => {
    expect(await syntaxIssues('/w/tsconfig.json', '{ // c\n "a": 1 }')).toEqual([])
    expect(await syntaxIssues('/w/x.jsonc', '{ /* c */ "a": 1 }')).toEqual([])
    const bad = await syntaxIssues('/w/tsconfig.json', '{ "a": }')
    expect(bad).toHaveLength(1)
    expect(bad[0]?.message).toMatch(/^invalid JSON/)
  })
})

describe('cssIssues', () => {
  it('accepts valid CSS with comments, strings, and nesting', () => {
    expect(cssIssues('/w/a.css', '/* } */\n.a::after { content: "}"; background: url(x.png) }\n@media (min-width: 1px) { .b { color: red } }')).toEqual([])
  })

  it.each([
    ['.a { color: red', 'unclosed', 1],
    ['.a { color: red } }', 'unexpected', 1],
    ['.a { content: "x }', 'unterminated string', 1],
    ['.a {}\n/* never closed', 'unterminated comment', 2],
    ['.a { width: calc(1px + 2px }', 'unexpected', 1],
  ])('reports %j', (text, message, line) => {
    const issues = cssIssues('/w/a.css', text)
    expect(issues).toHaveLength(1)
    expect(issues[0]?.message).toContain(message)
    expect(issues[0]?.line).toBe(line)
  })
})

describe('external parsers', () => {
  it.skipIf(!hasPython)('parses Python with the installed interpreter', async () => {
    resetPythonDetection()
    expect(await syntaxIssues('/w/a.py', 'def f():\n    return 1\n', { run })).toEqual([])
    const bad = await syntaxIssues('/w/a.py', 'def f(:\n    return 1\n', { run })
    expect(bad).toHaveLength(1)
    expect(bad[0]?.line).toBe(1)
    expect(bad[0]?.message).toMatch(/^syntax: /)
  })

  it('reports nothing for Python when no runner or no interpreter is available', async () => {
    resetPythonDetection()
    expect(await syntaxIssues('/w/a.py', 'def f(:', {})).toEqual([])
    expect(await syntaxIssues('/w/a.py', 'def f(:', { run: () => Promise.resolve(undefined) })).toEqual([])
    resetPythonDetection()
  })

  it('reports nothing for file types without a parser', async () => {
    expect(await syntaxIssues('/w/a.md', '# {')).toEqual([])
    expect(await syntaxIssues('/w/a.rs', 'fn (')).toEqual([])
  })
})
