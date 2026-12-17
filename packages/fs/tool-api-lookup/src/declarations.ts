/**
 * Reading exported declarations out of TypeScript declaration files (and plain ES modules) without a
 * compiler: one export per match, its one-line signature, and the whole block when asked for one name.
 * @module @eddym06/traceagent-tool-api-lookup/declarations
 */

/** One exported name found in a file. */
export interface Declaration {
  /** The exported name. */
  name: string
  /** The kind of declaration: function, class, interface, type, const, enum, namespace, or re-export. */
  kind: string
  /** The declaration's head on one line, without its body. */
  signature: string
  /** Where the declaration starts in its file's text (its JSDoc excluded). */
  start: number
}

/** One `export … from` line. */
export interface ReExport {
  /** The module the names come from, as written. */
  from: string
  /** The names, each with the name it is exported under; undefined for `export *`. */
  names?: Array<{ name: string; as: string }>
  /** For `export * as ns from`, the namespace name. */
  namespace?: string
}

const KINDS = String.raw`(function\*?|class|interface|type|const|let|var|enum|namespace|module)\s+([A-Za-z_$][\w$]*)`
const DECLARATION = new RegExp(String.raw`^export\s+(?:declare\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?` + KINDS, 'gm')
const LOCAL_DECLARATION = new RegExp(String.raw`^(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?` + KINDS, 'gm')
const STAR = /^export\s+(?:type\s+)?\*\s+(?:as\s+([A-Za-z_$][\w$]*)\s+)?from\s+['"]([^'"]+)['"]/gm
const NAMED = /^export\s+(?:type\s+)?\{([^}]*)\}\s*(?:from\s+['"]([^'"]+)['"])?/gm
const EXPORT_ASSIGNMENT = /^export\s*=\s*([A-Za-z_$][\w$]*)/m
const IDENT = String.raw`[A-Za-z_$][\w$]*`
const IMPORT = new RegExp(String.raw`^import\s+(?:type\s+)?(?:(${IDENT})\s*,?\s*)?(?:\{([^}]*)\}|\*\s+as\s+(${IDENT}))?\s*from\s+['"]([^'"]+)['"]`, 'gm')
const COMMONJS = /^[ \t]*(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/gm
const BLOCK_KINDS = new Set(['class', 'interface', 'enum', 'namespace', 'module'])

/**
 * Where a declaration's head ends: before its body for classes, interfaces, enums and namespaces,
 * and at the first `;` or line end outside brackets for the rest.
 * @param text - the file text.
 * @param start - where the declaration starts.
 * @param kind - the declaration kind.
 * @returns the index just past the head.
 */
function headEnd(text: string, start: number, kind: string): number {
  let depth = 0
  for (let index = start; index < text.length; index++) {
    const char = text[index] as string
    if (char === '{' && depth === 0 && (BLOCK_KINDS.has(kind) || opensBody(text.slice(start, index), kind))) return index
    if (char === '(' || char === '[' || char === '{') depth++
    else if (char === ')' || char === ']' || char === '}') depth--
    else if (depth === 0 && (char === ';' || (char === '\n' && !continues(text, index)))) return index
  }
  return text.length
}

/** Whether a `{` after this head starts a body (a function's, or a value's) rather than an object type. */
function opensBody(head: string, kind: string): boolean {
  const trimmed = head.trimEnd()
  if (trimmed.endsWith(')') || trimmed.endsWith('=>')) return true
  return kind !== 'type' && trimmed.endsWith('=')
}

/** Whether the line after this newline continues the declaration (`|`, `&`, `=>`, `extends`, …). */
function continues(text: string, newline: number): boolean {
  const before = text.slice(Math.max(0, newline - 2), newline).trimEnd()
  const after = /^\s*(\S+)/.exec(text.slice(newline + 1, newline + 40))
  if (/[=|&,:(<]$/.test(before) || before.endsWith('=>')) return true
  return after !== null && /^(?:[|&?:]|=>|extends\b|implements\b)/.test(after[1] as string)
}

/**
 * Where the brace that closes the one at `open` is, passing over comments and string literals.
 * @param text - the file text.
 * @param open - the index of a `{`.
 * @returns the index of its `}`, or the end of the text when it is not closed.
 */
export function matchingBrace(text: string, open: number): number {
  let depth = 0
  for (let index = open; index < text.length; index++) {
    const char = text[index] as string
    if (char === '/' && text[index + 1] === '*') index = text.indexOf('*/', index + 2) === -1 ? text.length : text.indexOf('*/', index + 2) + 1
    else if (char === '/' && text[index + 1] === '/') index = text.indexOf('\n', index) === -1 ? text.length : text.indexOf('\n', index)
    else if (char === '"' || char === "'" || char === '`') {
      let end = index + 1
      while (end < text.length && text[end] !== char) end += text[end] === '\\' ? 2 : 1
      index = end
    } else if (char === '{') depth++
    else if (char === '}' && --depth === 0) return index
  }
  return text.length
}

/** A declaration's head as one line without comments. */
function headSignature(text: string, start: number, kind: string, maxChars: number): string {
  return oneLine(withoutComments(text.slice(start, headEnd(text, start, kind))), maxChars)
}

/**
 * Drop block and line comments from a declaration head.
 * @param text - the head as written.
 * @returns the head without comments.
 */
export function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|\s)\/\/[^\n]*/g, '$1')
}

/**
 * Collapse a stretch of text to one line and cap its length.
 * @param text - the text.
 * @param maxChars - the most characters kept.
 * @returns the one-line text, ending in `…` when cut.
 */
export function oneLine(text: string, maxChars: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= maxChars ? line : `${line.slice(0, maxChars - 1)}…`
}

/**
 * The exported declarations a file states itself, in file order, plus names it exports with a bare
 * `export { a, b }` of local declarations.
 * @param text - the file text.
 * @param maxChars - the most characters in one signature.
 * @returns the declarations.
 */
export function exportedDeclarations(text: string, maxChars: number): Declaration[] {
  const found: Declaration[] = []
  for (const match of text.matchAll(DECLARATION)) {
    const start = match.index + (match[0].length - match[0].trimStart().length)
    const kind = (match[1] as string).replace('*', '')
    found.push({ name: match[2] as string, kind, signature: headSignature(text, start, kind, maxChars), start })
  }
  const locals = localDeclarations(text, maxChars)
  const imports = importBindings(text)
  for (const reExport of reExports(text)) {
    if (reExport.from !== '' || reExport.names === undefined) continue
    for (const { name, as } of reExport.names) {
      const local = locals.filter(declaration => declaration.name === name)
      if (local.length === 0 && !imports.has(name)) found.push({ name: as, kind: 'export', signature: name === as ? name : `${name} as ${as}`, start: 0 })
      for (const declaration of local) found.push({ ...declaration, name: as })
    }
  }
  const assigned = EXPORT_ASSIGNMENT.exec(text)
  if (assigned !== null) {
    const target = assigned[1] as string
    const named = locals.filter(declaration => declaration.name === target)
    if (named.length === 0) found.push({ name: target, kind: 'export', signature: `export = ${target}`, start: 0 })
    for (const declaration of named) {
      if (declaration.kind === 'namespace') found.push(...namespaceMembers(text, declaration, maxChars))
      else found.push(declaration)
    }
  }
  return found
}

/**
 * The declarations one level inside a namespace block, such as the members of `declare namespace ts`
 * that `export = ts` exports.
 * @param text - the file text.
 * @param namespace - the namespace declaration.
 * @param maxChars - the most characters in one signature.
 * @returns the members, each with its position in the file.
 */
export function namespaceMembers(text: string, namespace: Declaration, maxChars: number): Declaration[] {
  const open = headEnd(text, namespace.start, 'namespace')
  const close = matchingBrace(text, open)
  const body = text.slice(open + 1, close)
  const indent = /\n([ \t]+)\S/.exec(body)?.[1] ?? ''
  const member = new RegExp(String.raw`\n${indent}(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?` + KINDS, 'g')
  const found: Declaration[] = []
  for (const match of body.matchAll(member)) {
    const start = open + 1 + match.index + 1 + indent.length
    const kind = (match[1] as string).replace('*', '')
    found.push({ name: match[2] as string, kind, signature: headSignature(text, start, kind, maxChars), start })
  }
  return found
}

/**
 * Every top-level-looking declaration in a file, exported or not; used to find what a bare
 * `export { name }` points to.
 * @param text - the file text.
 * @param maxChars - the most characters in one signature.
 * @returns the declarations.
 */
export function localDeclarations(text: string, maxChars: number): Declaration[] {
  const found: Declaration[] = []
  for (const match of text.matchAll(LOCAL_DECLARATION)) {
    const start = match.index + (match[0].length - match[0].trimStart().length)
    const kind = (match[1] as string).replace('*', '')
    found.push({ name: match[2] as string, kind, signature: headSignature(text, start, kind, maxChars), start })
  }
  return found
}

/**
 * The names inside the braces of an import or export list, without comments and `type` markers.
 * Anything that is not a name or `name as other` is passed over.
 * @param list - the text between the braces.
 * @returns each name with the name it has on the other side of `as` (the same name without one).
 */
export function nameList(list: string): Array<{ name: string; local: string }> {
  const names: Array<{ name: string; local: string }> = []
  for (const part of withoutComments(list).split(',')) {
    const parsed = /^\s*(?:type\s+)?([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*$/.exec(part)
    if (parsed !== null) names.push({ name: parsed[1] as string, local: parsed[2] ?? parsed[1] as string })
  }
  return names
}

/**
 * The `export … from` and bare `export { … }` lines of a file; a bare one has `from` set to ''.
 * @param text - the file text.
 * @returns the re-exports in file order.
 */
export function reExports(text: string): ReExport[] {
  const found: Array<ReExport & { at: number }> = []
  for (const match of text.matchAll(STAR)) {
    const entry: ReExport & { at: number } = { from: match[2] as string, at: match.index }
    if (match[1] !== undefined) entry.namespace = match[1]
    found.push(entry)
  }
  for (const match of text.matchAll(NAMED)) {
    const names = nameList(match[1] as string).map(({ name, local }) => ({ name, as: local }))
    found.push({ from: match[2] ?? '', names, at: match.index })
  }
  return found.sort((a, b) => a.at - b.at).map(({ at: _at, ...entry }) => entry)
}

/**
 * The names a file imports, each with the module and the name it has there (`default` for a default
 * import, `*` for a namespace import).
 * @param text - the file text.
 * @returns the bindings by local name.
 */
export function importBindings(text: string): Map<string, { from: string; name: string }> {
  const bindings = new Map<string, { from: string; name: string }>()
  for (const match of text.matchAll(IMPORT)) {
    const from = match[4] as string
    if (match[1] !== undefined) bindings.set(match[1], { from, name: 'default' })
    if (match[3] !== undefined) bindings.set(match[3], { from, name: '*' })
    for (const { name, local } of nameList(match[2] ?? '')) bindings.set(local, { from, name })
  }
  return bindings
}

/**
 * The re-exports a file makes from other modules: its `export … from` lines, and bare
 * `export { name }` lines whose names it imported (the shape bundled declaration files use).
 * @param text - the file text.
 * @returns the re-exports, each with the module it reads from.
 */
export function moduleReExports(text: string): ReExport[] {
  const imports = importBindings(text)
  const found: ReExport[] = []
  for (const reExport of reExports(text)) {
    if (reExport.from !== '') {
      found.push(reExport)
      continue
    }
    // A bare `export { … }` always has names; only `export * from` lacks them, and that has a module.
    for (const { name, as } of reExport.names as Array<{ name: string; as: string }>) {
      const binding = imports.get(name)
      if (binding === undefined) continue
      found.push(binding.name === '*' ? { from: binding.from, namespace: as } : { from: binding.from, names: [{ name: binding.name, as }] })
    }
  }
  return found
}

/**
 * The names a CommonJS file assigns to `exports.name` or `module.exports.name`.
 * @param text - the file text.
 * @returns the names in file order, each once.
 */
export function commonJsExports(text: string): string[] {
  const names: string[] = []
  for (const match of text.matchAll(COMMONJS)) {
    const name = match[1] as string
    if (!names.includes(name)) names.push(name)
  }
  return names
}

/**
 * The whole text of a declaration, with the JSDoc right above it, capped to some lines.
 * @param text - the file text.
 * @param declaration - a declaration found in that text.
 * @param maxLines - the most lines returned.
 * @returns the block, with a last line saying how many lines were cut.
 */
export function declarationBlock(text: string, declaration: Declaration, maxLines: number): string {
  let start = declaration.start
  const before = text.slice(0, start).trimEnd()
  if (before.endsWith('*/')) {
    const open = before.lastIndexOf('/**')
    if (open >= 0) start = open
  }
  let end = headEnd(text, declaration.start, declaration.kind)
  if (text[end] === '{') end = matchingBrace(text, end)
  const lines = text.slice(start, end + 1).trimEnd().split('\n')
  if (lines.length <= maxLines) return lines.join('\n')
  return [...lines.slice(0, maxLines), `… ${String(lines.length - maxLines)} more lines`].join('\n')
}

/**
 * The declaration files a relative module specifier in a declaration file can point to, most likely first.
 * @param fromFile - the declaration file's path, relative to the lookup root.
 * @param specifier - the module specifier, such as `./types.js`.
 * @returns candidate paths.
 */
export function declarationCandidates(fromFile: string, specifier: string): string[] {
  const folder = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : ''
  const joined = normalizePath(folder === '' ? specifier : `${folder}/${specifier}`)
  if (/\.d\.[mc]?ts$/.test(joined)) return [joined]
  const bare = joined.replace(/\.(?:[mc]?js|tsx?|[mc]ts)$/, '')
  return [`${bare}.d.ts`, `${bare}.d.mts`, `${bare}.d.cts`, `${bare}/index.d.ts`, `${bare}.ts`]
}

/**
 * Resolve `.` and `..` segments in a slash path.
 * @param path - the path.
 * @returns the path without `.` and `..` segments (leading `..` kept).
 */
export function normalizePath(path: string): string {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..' && parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop()
    else parts.push(part)
  }
  return parts.join('/')
}
