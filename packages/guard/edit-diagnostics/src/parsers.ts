/**
 * Fast syntax checks for the post-edit diagnostics guard. Scripts, JSON, YAML, TOML, and CSS are
 * parsed in process; Python and shell scripts use the interpreter's own parser when one is
 * installed. A file type without a parser, or a parser that is unavailable, reports nothing.
 * @module @eddym06/traceagent-edit-diagnostics/parsers
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import type { Issue, ParserTools, Runner } from './types.ts'

/** The TypeScript compiler API module. */
export type Ts = typeof import('typescript')

const SCRIPT_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'])
/** JSON dialects that allow comments, which a strict parse would report as errors. */
const COMMENTED_JSON = /^(tsconfig|jsconfig).*\.json$|\.jsonc$/i
const MESSAGE_CHARS = 200
const TOOL_TIMEOUT_MS = 4000

/** Where each external-parser language reports a syntax error. */
const PYTHON_PROGRAM = [
  'import ast, sys',
  'try:',
  '    ast.parse(open(sys.argv[1], "rb").read(), sys.argv[1])',
  '    print("OK")',
  'except SyntaxError as error:',
  '    print("ERR\\t%s\\t%s\\t%s" % (error.lineno or 1, error.offset or 1, error.msg))',
].join('\n')

let typescript: Promise<Ts> | undefined
let pythonCommand: string | null | undefined

/**
 * Load the TypeScript compiler once, on first use.
 * @returns the compiler module.
 */
export function loadTypescript(): Promise<Ts> {
  typescript ??= import('typescript').then(module => module.default)
  return typescript
}

function issue(path: string, line: number, column: number, message: string): Issue {
  return { path, line, column, message: message.slice(0, MESSAGE_CHARS) }
}

function lineColumn(text: string, offset: number): { line: number; column: number } {
  const lines = text.slice(0, Math.max(0, offset)).split('\n')
  return { line: lines.length, column: (lines[lines.length - 1]?.length ?? 0) + 1 }
}

async function scriptIssues(path: string, text: string): Promise<Issue[]> {
  const ts = await loadTypescript()
  const output = ts.transpileModule(text, {
    fileName: path,
    reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.Preserve, allowJs: true, target: ts.ScriptTarget.ESNext },
  })
  return (output.diagnostics ?? [])
    .filter(diagnostic => (
      diagnostic.category === ts.DiagnosticCategory.Error && diagnostic.file !== undefined && diagnostic.start !== undefined
    ))
    .map((diagnostic) => {
      const where = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0) ?? { line: 0, character: 0 }
      return issue(path, where.line + 1, where.character + 1, `syntax: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`)
    })
}

async function commentedJsonIssues(path: string, text: string): Promise<Issue[]> {
  const ts = await loadTypescript()
  const parsed = ts.parseConfigFileTextToJson(path, text)
  const error = parsed.error
  if (error === undefined) return []
  const where = lineColumn(text, error.start ?? 0)
  return [issue(path, where.line, where.column, `invalid JSON: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}`)]
}

function jsonIssues(path: string, text: string): Issue[] {
  try {
    JSON.parse(text)
    return []
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    const position = /position (\d+)/.exec(message)
    const where = position === null ? { line: 1, column: 1 } : lineColumn(text, Number(position[1]))
    return [issue(path, where.line, where.column, `invalid JSON: ${message}`)]
  }
}

async function yamlIssues(path: string, text: string): Promise<Issue[]> {
  const yaml = await import('js-yaml')
  try {
    yaml.loadAll(text)
    return []
  } catch (error: unknown) {
    const failure = error as { reason?: string; message?: string; mark?: { line: number; column: number } }
    const reason = failure.reason ?? failure.message ?? String(error)
    // Custom tags such as the `!!js` expressions of cordis.yml are valid for their loader.
    if (/unknown tag/i.test(reason)) return []
    return [issue(path, (failure.mark?.line ?? 0) + 1, (failure.mark?.column ?? 0) + 1, `syntax: ${reason}`)]
  }
}

async function tomlIssues(path: string, text: string): Promise<Issue[]> {
  const toml = await import('smol-toml')
  try {
    toml.parse(text)
    return []
  } catch (error: unknown) {
    const failure = error as { line?: number; column?: number; message?: string }
    const first = (failure.message ?? String(error)).split('\n')[0] ?? 'invalid TOML'
    return [issue(path, failure.line ?? 1, failure.column ?? 1, `syntax: ${first}`)]
  }
}

/**
 * Find unbalanced brackets, unterminated comments, and unterminated strings in CSS.
 * @param path - file path, for the reported issues.
 * @param text - CSS source.
 * @returns the first problem found, or an empty list.
 */
export function cssIssues(path: string, text: string): Issue[] {
  const closers: Record<string, string> = { '{': '}', '(': ')', '[': ']' }
  const open: { char: string; line: number; column: number }[] = []
  let line = 1
  let column = 1
  let index = 0
  const step = (): void => {
    if (text[index] === '\n') {
      line += 1
      column = 1
    } else {
      column += 1
    }
    index += 1
  }
  while (index < text.length) {
    const char = text[index] as string
    if (char === '/' && text[index + 1] === '*') {
      const start = { line, column }
      const end = text.indexOf('*/', index + 2)
      if (end < 0) return [issue(path, start.line, start.column, 'syntax: unterminated comment')]
      while (index < end + 2) step()
      continue
    }
    if (char === '"' || char === '\'') {
      const start = { line, column }
      step()
      while (index < text.length && text[index] !== char && text[index] !== '\n') {
        if (text[index] === '\\') step()
        step()
      }
      if (text[index] !== char) return [issue(path, start.line, start.column, 'syntax: unterminated string')]
      step()
      continue
    }
    if (char in closers) {
      open.push({ char, line, column })
    } else if (char === '}' || char === ')' || char === ']') {
      const top = open.pop()
      if (top === undefined || closers[top.char] !== char) {
        return [issue(path, line, column, `syntax: unexpected '${char}'`)]
      }
    }
    step()
  }
  const unclosed = open.pop()
  return unclosed === undefined ? [] : [issue(path, unclosed.line, unclosed.column, `syntax: unclosed '${unclosed.char}'`)]
}

async function withTempFile<T>(text: string, extension: string, use: (file: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'ta-diagnostics-'))
  try {
    const file = join(directory, `source${extension}`)
    await writeFile(file, text, { mode: 0o600 })
    return await use(file)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function runPython(run: Runner, file: string): Promise<string | undefined> {
  const candidates = pythonCommand === undefined ? ['python3', 'python'] : pythonCommand === null ? [] : [pythonCommand]
  for (const command of candidates) {
    const result = await run([command, '-I', '-c', PYTHON_PROGRAM, file], TOOL_TIMEOUT_MS)
    const output = result?.stdout.trim() ?? ''
    if (result?.exitCode === 0 && (output === 'OK' || output.startsWith('ERR\t'))) {
      pythonCommand = command
      return output
    }
  }
  pythonCommand = null
  return undefined
}

async function pythonIssues(path: string, text: string, run: Runner): Promise<Issue[]> {
  const output = await withTempFile(text, '.py', file => runPython(run, file))
  if (output === undefined || output === 'OK') return []
  const [, line, column, ...message] = output.split('\t')
  return [issue(path, Number(line) || 1, Number(column) || 1, `syntax: ${message.join('\t')}`)]
}

async function shellIssues(path: string, text: string, run: Runner): Promise<Issue[]> {
  const result = await withTempFile(text, '.sh', file => run(['bash', '-n', file], TOOL_TIMEOUT_MS))
  if (result === undefined || result.exitCode === 0) return []
  const line = /line (\d+)/.exec(result.stderr)
  const detail = result.stderr.split('\n').find(row => row.includes('syntax error')) ?? result.stderr.split('\n')[0] ?? 'syntax error'
  return [issue(path, line === null ? 1 : Number(line[1]), 1, `syntax: ${detail.trim()}`)]
}

/**
 * Syntax errors of a file, found without a language server.
 * @param path - file path; only its name and extension select the parser.
 * @param text - file content.
 * @param tools - optional command runner for Python and shell scripts.
 * @returns the errors, empty when the file parses, has no parser, or its parser is unavailable.
 */
export async function syntaxIssues(path: string, text: string, tools: ParserTools = {}): Promise<Issue[]> {
  const extension = extname(path).toLowerCase()
  const name = basename(path)
  if (SCRIPT_EXTENSIONS.has(extension)) return await scriptIssues(path, text)
  if (extension === '.json' || extension === '.jsonc') {
    return COMMENTED_JSON.test(name) || /[\\/]\.vscode[\\/]/.test(path) ? await commentedJsonIssues(path, text) : jsonIssues(path, text)
  }
  if (extension === '.yaml' || extension === '.yml') return await yamlIssues(path, text)
  if (extension === '.toml') return await tomlIssues(path, text)
  if (extension === '.css') return cssIssues(path, text)
  if (extension === '.py' && tools.run !== undefined) return await pythonIssues(path, text, tools.run)
  if ((extension === '.sh' || extension === '.bash') && process.platform !== 'win32' && tools.run !== undefined) {
    return await shellIssues(path, text, tools.run)
  }
  return []
}

/** Forget the detected Python executable, so the next check looks again. */
export function resetPythonDetection(): void {
  pythonCommand = undefined
}
