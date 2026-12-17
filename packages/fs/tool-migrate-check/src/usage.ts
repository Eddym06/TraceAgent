/**
 * Finding the code that uses a dependency: the source files that import it, and the lines in
 * them that use a given name.
 * @module
 */

/** One line of code that uses names a note mentions. */
export interface Place {
  /** Workspace-relative path with `/` separators. */
  path: string
  /** 1-based line number. */
  line: number
  /** The line, trimmed and cut to a bounded length. */
  code: string
  /** The names found on the line. */
  names: string[]
}

/** File extensions read as code, by language. */
export const CODE_EXTENSIONS: Readonly<Record<'node' | 'python', readonly string[]>> = {
  node: ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte', '.astro'],
  python: ['.py', '.pyi'],
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The pattern of an import of a dependency.
 * @param language - `node` for `import`, `require`, and `import()`; `python` for `import` and `from … import`.
 * @param name - the package name for Node, the top-level module for Python.
 * @returns a multi-line pattern.
 */
export function importPattern(language: 'node' | 'python', name: string): RegExp {
  if (language === 'node') {
    return new RegExp(String.raw`(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|\bimport\s+)['"]${escape(name)}(?:/[^'"]*)?['"]`)
  }
  return new RegExp(String.raw`^\s*(?:from\s+${escape(name)}(?:\.[\w.]+)?\s+import\b|import\s+(?:[\w.]+\s*,\s*)*${escape(name)}\b)`, 'm')
}

/**
 * The lines of a file that use any of the names, as whole identifiers.
 * @param path - the file's workspace-relative path.
 * @param text - the file's text.
 * @param names - the names to look for.
 * @param maxCodeChars - longest code excerpt kept per line.
 * @returns one place per matching line, in line order.
 */
export function findPlaces(path: string, text: string, names: readonly string[], maxCodeChars: number): Place[] {
  if (names.length === 0) return []
  const pattern = new RegExp(String.raw`(?<![\w$])(?:${names.map(escape).join('|')})(?![\w$])`, 'g')
  const places: Place[] = []
  const lines = text.replaceAll('\r\n', '\n').split('\n')
  for (const [index, line] of lines.entries()) {
    const found = [...new Set([...line.matchAll(pattern)].map(match => match[0]))]
    if (found.length === 0) continue
    const trimmed = line.trim()
    places.push({ path, line: index + 1, code: trimmed.length > maxCodeChars ? `${trimmed.slice(0, maxCodeChars - 1)}…` : trimmed, names: found })
  }
  return places
}
