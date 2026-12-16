/**
 * Reader and editor for the YAML frontmatter of a `SKILL.md`. The body and every
 * frontmatter key other than `description` must survive an edit byte for byte,
 * so the file is spliced as text instead of parsed and re-serialized.
 */

import { isSkillName } from '@eddym06/traceagent-skill'

/** Longest description the manager stores, in characters. */
export const MAX_DESCRIPTION_LENGTH = 600

/** Frontmatter fields the manager reads. */
export interface SkillFrontmatter {
  name: string
  description: string
}

const KEY_LINE = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/

/* jscpd:ignore-start -- the front-matter quoting mirrors ta-host-mcp-manager patch-file; both managers ship independently. */
/** Single-quote one YAML scalar, the only quoting the manager writes. */
function yamlString(value: string): string {
  return `'${value.replaceAll('\'', '\'\'')}'`
}

function unquote(raw: string): string {
  const value = raw.trim()
  if (value.length >= 2 && value.startsWith('\'') && value.endsWith('\'')) {
    return value.slice(1, -1).replaceAll('\'\'', '\'')
  }
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value) as string
    } catch {
      return value.slice(1, -1)
    }
  }
  return value
}

/**
 * Collapse whitespace so a description stays one line within the length cap.
 * @param value - the raw description.
 * @returns the cleaned description.
 */
export function cleanDescription(value: string): string {
  return value.replaceAll(/\s+/g, ' ').trim().slice(0, MAX_DESCRIPTION_LENGTH)
}
/* jscpd:ignore-end */

/** Line indexes of the frontmatter block: `[open, close]`, or undefined when the file has none. */
function frontmatterSpan(lines: readonly string[]): { open: number; close: number } | undefined {
  if ((lines[0] ?? '').trim() !== '---') return undefined
  for (let i = 1; i < lines.length; i += 1) {
    if ((lines[i] ?? '').trim() === '---') return { open: 0, close: i }
  }
  return undefined
}

/** Range of lines one key owns: its own line plus indented or blank continuation lines. */
function keyRange(lines: readonly string[], span: { open: number; close: number }, key: string): [number, number] | undefined {
  for (let i = span.open + 1; i < span.close; i += 1) {
    const match = KEY_LINE.exec(lines[i] ?? '')
    if (match === null || match[1] !== key) continue
    let end = i + 1
    while (end < span.close && (/^\s+\S/.test(lines[end] ?? ''))) end += 1
    return [i, end]
  }
  return undefined
}

/** Value of a key, folding block scalars (`>`, `|`) and continuation lines into one line. */
function readKey(lines: readonly string[], span: { open: number; close: number }, key: string): string {
  const range = keyRange(lines, span, key)
  if (range === undefined) return ''
  const first = KEY_LINE.exec(lines[range[0]] ?? '')?.[2] ?? ''
  const rest = lines.slice(range[0] + 1, range[1]).map(line => line.trim())
  if (/^[>|][+-]?$/.test(first.trim())) return rest.join(' ').trim()
  return unquote([first, ...rest].join(' '))
}

/**
 * Read the name and description of a skill file.
 * @param text - the file content.
 * @returns the fields, or undefined when the file has no frontmatter.
 */
export function readFrontmatter(text: string): SkillFrontmatter | undefined {
  const lines = text.split(/\r?\n/)
  const span = frontmatterSpan(lines)
  if (span === undefined) return undefined
  return { name: readKey(lines, span, 'name'), description: readKey(lines, span, 'description') }
}

/**
 * Body of a skill: everything after the frontmatter.
 * @param text - the file content.
 * @returns the instructions the model loads.
 */
export function readBody(text: string): string {
  const lines = text.split(/\r?\n/)
  const span = frontmatterSpan(lines)
  return (span === undefined ? lines : lines.slice(span.close + 1)).join('\n').trim()
}

/**
 * Validate a create request and render the file.
 * @param input - the skill's name, description, and instructions.
 * @returns the file text, or the reason the request is invalid.
 */
export function renderSkill(input: { name: string; description: string; body: string }): { text: string } | { error: string } {
  if (!isSkillName(input.name) || input.name.length > 64) {
    return { error: 'name must be lowercase letters, digits, and single hyphens (up to 64 characters)' }
  }
  if (input.body.trim() === '') return { error: 'the skill needs instructions' }
  if (input.description === '') return { error: 'the skill needs a description' }
  return {
    text: `---\nname: ${input.name}\ndescription: ${yamlString(input.description)}\n---\n\n${input.body.trim()}\n`,
  }
}

/**
 * Set or replace the `description:` of a skill file.
 * @param text - the current file content.
 * @param description - the new routing description.
 * @returns the next content, or undefined when the file has no frontmatter.
 */
export function setDescription(text: string, description: string): string | undefined {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const span = frontmatterSpan(lines)
  if (span === undefined) return undefined
  const line = `description: ${yamlString(cleanDescription(description))}`
  const range = keyRange(lines, span, 'description')
  if (range === undefined) lines.splice(span.close, 0, line)
  else lines.splice(range[0], range[1] - range[0], line)
  return lines.join(eol)
}
