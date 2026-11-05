/**
 * Pure helpers of the post-edit diagnostics guard: which files a tool call names, which lines an
 * edit changed, the in-process syntax check, and the model-facing report.
 * @module @eddym06/traceagent-edit-diagnostics/check
 */

import { basename, extname } from 'node:path'

/** One error the check found. */
export interface Issue {
  /** Absolute path of the file. */
  readonly path: string
  /** One-based line. */
  readonly line: number
  /** One-based column. */
  readonly column: number
  readonly message: string
}

/** An inclusive one-based line range; `from > to` means no line changed. */
export interface LineRegion {
  readonly from: number
  readonly to: number
}

const SCRIPT_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'])
/** JSON dialects that allow comments, which a strict parse would report as errors. */
const COMMENTED_JSON = /^(tsconfig|jsconfig).*\.json$|\.jsonc$/i
const MESSAGE_CHARS = 200

/**
 * File paths named by a file-editing tool call: `file_path`, or `edits[].file_path`.
 * @param args - the call's raw arguments.
 * @returns the paths, in call order, without duplicates.
 */
export function collectPaths(args: unknown): string[] {
  const value = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>
  const names: unknown[] = [value.file_path]
  if (Array.isArray(value.edits) && value.preview !== true) {
    names.push(...value.edits.map(entry => (entry as { file_path?: unknown } | null)?.file_path))
  }
  return [...new Set(names.filter((name): name is string => typeof name === 'string' && name.length > 0))]
}

/**
 * The lines of `after` that differ from `before`, as the span between their common first and last
 * lines. Several separate edits in one file widen the span to cover everything between them.
 * @param before - text before the edits; empty for a new file.
 * @param after - text after the edits.
 * @returns the changed span, one-based and inclusive.
 */
export function changedLines(before: string, after: string): LineRegion {
  const oldLines = before.split('\n')
  const newLines = after.split('\n')
  let start = 0
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start += 1
  let oldEnd = oldLines.length
  let newEnd = newLines.length
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1
    newEnd -= 1
  }
  return { from: start + 1, to: newEnd }
}

/**
 * Whether a line lies in the changed span or within `margin` lines of it.
 * @param region - the changed span.
 * @param line - one-based line to test.
 * @param margin - lines of tolerance on each side.
 * @returns true when the line is inside.
 */
export function inRegion(region: LineRegion, line: number, margin: number): boolean {
  return line >= region.from - margin && line <= Math.max(region.from, region.to) + margin
}

function lineColumn(text: string, offset: number): { line: number; column: number } {
  const head = text.slice(0, Math.max(0, offset))
  const lines = head.split('\n')
  return { line: lines.length, column: (lines[lines.length - 1]?.length ?? 0) + 1 }
}

/**
 * Syntax errors of a file, found without a language server. Scripts use the TypeScript parser and
 * `.json` uses `JSON.parse`; other file types and JSON dialects with comments report nothing.
 * @param path - file path; only its name and extension select the parser.
 * @param text - file content.
 * @returns the errors, empty when the file parses or has no parser.
 */
export async function syntaxIssues(path: string, text: string): Promise<Issue[]> {
  const extension = extname(path).toLowerCase()
  if (extension === '.json' && !COMMENTED_JSON.test(basename(path)) && !/[\\/]\.vscode[\\/]/.test(path)) {
    try {
      JSON.parse(text)
      return []
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      const position = /position (\d+)/.exec(message)
      const where = position === null ? { line: 1, column: 1 } : lineColumn(text, Number(position[1]))
      return [{ path, ...where, message: `invalid JSON: ${message}`.slice(0, MESSAGE_CHARS) }]
    }
  }
  if (!SCRIPT_EXTENSIONS.has(extension)) return []
  const ts = (await import('typescript')).default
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
      return {
        path,
        line: where.line + 1,
        column: where.character + 1,
        message: `syntax: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`.slice(0, MESSAGE_CHARS),
      }
    })
}

/**
 * Render issues as the steer message the model receives.
 * @param issues - new errors, grouped by file in the order given.
 * @param limit - most issues quoted; the rest are counted.
 * @returns the message text.
 */
export function formatReport(issues: readonly Issue[], limit: number): string {
  const shown = issues.slice(0, limit)
  const lines = ['Your edits introduced errors that were not in these files before. Fix them before finishing:']
  let current = ''
  for (const issue of shown) {
    if (issue.path !== current) {
      current = issue.path
      lines.push(issue.path)
    }
    lines.push(`  ${String(issue.line)}:${String(issue.column)} ${issue.message}`)
  }
  if (issues.length > shown.length) lines.push(`(${String(issues.length - shown.length)} more not shown)`)
  return lines.join('\n')
}
