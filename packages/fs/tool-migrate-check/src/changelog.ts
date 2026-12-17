/**
 * Reading a changelog: the version sections it holds, the notes in each, which notes say
 * something breaks or goes away, and the code names a note mentions.
 * @module
 */

/** A version number split for comparison. */
export interface Version {
  /** The text as written, without a leading `v`. */
  text: string
  /** Major, minor, and patch; a missing part counts as 0. */
  parts: [number, number, number]
  /** The pre-release tag after `-`, empty for a release. */
  pre: string
}

/** One note of a version section. */
export interface Note {
  /** The version the note belongs to. */
  version: string
  /** The note on one line. */
  text: string
  /** True when the note or the heading above it says something breaks, is removed, renamed, or deprecated. */
  breaking: boolean
}

/** One version section of a changelog. */
export interface Section {
  version: Version
  notes: Note[]
}

const VERSION = /(?<![\w.])v?(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?![\w])/
const UNDERLINE = /^\s*([=\-~^*+#])\1{2,}\s*$/
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+/
const BREAKING = new RegExp(String.raw`\b(?:breaking|removed?|removes|removing|drop(?:ped|s)?|renamed?|renames|deprecat\w*|no longer`
  + String.raw`|replaced?|replaces|must now|now requires?|incompatible|unsupported)\b`, 'i')

/** File names that hold a changelog, any case, with or without an extension. */
export const CHANGELOG_NAMES = /^(?:changelog|changes|history|news|releases|release[-_]notes)(?:\.(?:md|markdown|txt|rst))?$/i

/**
 * Parse a version number.
 * @param text - the text, such as `4.1.0`, `v2.0`, or `1.0.0-beta.2`.
 * @returns the version, or undefined when the text holds none.
 */
export function parseVersion(text: string): Version | undefined {
  const match = VERSION.exec(text)
  if (match === null) return undefined
  const [, major, minor, patch, pre] = match
  return {
    text: match[0].replace(/^v/, ''),
    parts: [Number(major), Number(minor), Number(patch ?? '0')],
    pre: pre ?? '',
  }
}

/**
 * Compare two versions the way semver orders them: a pre-release sorts before its release.
 * @param left - one version.
 * @param right - the other.
 * @returns a negative number, zero, or a positive number.
 */
export function compareVersions(left: Version, right: Version): number {
  for (let index = 0; index < 3; index++) {
    const difference = (left.parts[index] as number) - (right.parts[index] as number)
    if (difference !== 0) return difference
  }
  if (left.pre === right.pre) return 0
  if (left.pre === '') return 1
  if (right.pre === '') return -1
  return comparePre(left.pre, right.pre)
}

function comparePre(left: string, right: string): number {
  const leftParts = left.split('.')
  const rightParts = right.split('.')
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const a = leftParts[index]
    const b = rightParts[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    const numeric = /^\d+$/.test(a) && /^\d+$/.test(b)
    const difference = numeric ? Number(a) - Number(b) : a < b ? -1 : a > b ? 1 : 0
    if (difference !== 0) return difference
  }
  return 0
}

/** A heading line's text and level, or undefined when the line is no heading. */
function heading(lines: readonly string[], index: number): { text: string; level: number } | undefined {
  const line = lines[index] as string
  const hashes = /^(#{1,6})\s+(.*)$/.exec(line)
  if (hashes !== null) return { text: hashes[2] as string, level: (hashes[1] as string).length }
  const next = lines[index + 1]
  if (line.trim().length > 0 && next !== undefined && UNDERLINE.test(next) && !UNDERLINE.test(line)) return { text: line.trim(), level: next.trim().startsWith('=') ? 1 : 2 }
  return undefined
}

/**
 * Whether a line's text opens with a version, as release headings do: `4.0.0`, `v4.0.0`,
 * `[4.0.0](link)`, `Version 4.0.0`, `Release 4.0.0`, `name@4.0.0`, or `name 4.0.0`.
 */
function opensWithVersion(text: string, packageName: string): boolean {
  const name = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^\\W*(?:(?:[\\w@/.-]+@)|(?:${name}\\s+))?(?:v(?:ersion)?\\s*|release\\s+)?\\[?v?\\d+\\.\\d+`, 'i').test(text)
}

/** The version a line starts a section for: a heading or a short unindented line that opens with a version. */
function sectionVersion(lines: readonly string[], index: number, packageName: string): Version | undefined {
  const line = lines[index] as string
  const found = heading(lines, index)
  const text = found === undefined ? line : found.text
  if (found === undefined && (BULLET.test(line) || /^\s/.test(line) || line.length > 80)) return undefined
  return opensWithVersion(text, packageName) ? parseVersion(text.slice(0, 80)) : undefined
}

/**
 * Split a changelog into its version sections, newest or oldest first as written. Text
 * before the first version, and under a heading with no version (such as Unreleased), is left out.
 * @param text - the changelog.
 * @param packageName - the dependency, whose name may open a release heading.
 * @returns the sections.
 */
export function parseChangelog(text: string, packageName: string): Section[] {
  const lines = text.replaceAll('\r\n', '\n').split('\n')
  const sections: Section[] = []
  let current: Section | undefined
  let topic = ''
  let note: string[] | undefined
  const flush = (): void => {
    if (current !== undefined && note !== undefined) {
      const joined = note.join(' ').replace(/\s+/g, ' ').trim()
      const breaking = BREAKING.test(joined) || BREAKING.test(topic)
      if (joined.length > 0) current.notes.push({ version: current.version.text, text: joined, breaking })
    }
    note = undefined
  }
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] as string
    if (UNDERLINE.test(line)) continue
    const version = sectionVersion(lines, index, packageName)
    const found = heading(lines, index)
    if (version !== undefined) {
      flush()
      current = { version, notes: [] }
      sections.push(current)
      topic = ''
      continue
    }
    if (found !== undefined) {
      flush()
      // A heading without a version: a topic inside the section (### Breaking Changes), or a
      // section of its own (## Unreleased) whose notes belong to no version.
      if (current !== undefined && found.level >= 3) topic = found.text
      else if (/unreleased|upcoming|next/i.test(found.text)) current = undefined
      else topic = found.text
      continue
    }
    if (line.trim().length === 0) {
      flush()
      continue
    }
    if (BULLET.test(line) || note === undefined) {
      flush()
      note = [line.replace(BULLET, '')]
    } else {
      note.push(line)
    }
  }
  flush()
  return sections
}

const STOP_WORDS = new Set([
  'abstract', 'any', 'async', 'await', 'bigint', 'boolean', 'break', 'case', 'catch', 'class', 'const', 'continue', 'default',
  'delete', 'dict', 'else', 'enum', 'export', 'extends', 'false', 'float', 'for', 'from', 'function', 'import', 'interface',
  'int', 'list', 'let', 'module', 'never', 'new', 'none', 'null', 'number', 'object', 'option', 'options', 'promise',
  'require', 'return', 'self', 'str', 'string', 'super', 'symbol', 'this', 'throw', 'true', 'try', 'tuple', 'type', 'typeof',
  'undefined', 'unknown', 'var', 'void', 'while', 'with', 'yield', 'and', 'not', 'the', 'see', 'use', 'now', 'was', 'are',
])

/**
 * The code names a note mentions: identifiers inside backticks, and names written as `name()`.
 * Short words, keywords, type words, and the package's own name are left out.
 * @param note - the note text.
 * @param packageName - the dependency, whose name is no API of its own.
 * @returns the names, in the order they appear.
 */
export function mentionedNames(note: string, packageName: string): string[] {
  const own = new Set(packageName.split(/[^\w$]+/).filter(part => part.length > 0).map(part => part.toLowerCase()))
  const names: string[] = []
  const add = (name: string): void => {
    const lower = name.toLowerCase()
    if (name.length < 3 || /^\d/.test(name) || STOP_WORDS.has(lower) || own.has(lower) || names.includes(name)) return
    names.push(name)
  }
  for (const span of note.matchAll(/`([^`\n]+)`/g)) {
    for (const token of (span[1] as string).matchAll(/(?<![\w$])[A-Za-z_$][\w$]*/g)) add(token[0])
  }
  const outside = note.replace(/`[^`\n]*`/g, ' ')
  for (const call of outside.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\(\)/g)) add(call[1] as string)
  return names
}
