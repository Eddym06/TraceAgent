/**
 * Recovery for an `old_string` that does not occur in the file only because of mistakes models
 * make when copying text: line-number prefixes from `read` output, trailing whitespace, and a wrong
 * indentation. It matches whole lines and never guesses within a line.
 * @module @eddym06/traceagent-fs-local/repair
 */

/** `read` prefixes each line with its number and `: `. */
const READ_PREFIX = /^\s*\d+: ?/

/** A recovered edit: the content after replacing the one block that matched. */
export interface RepairedEdit {
  readonly content: string
}

function nonBlank(lines: readonly string[]): string[] {
  return lines.filter(line => line.trim() !== '')
}

function stripReadPrefixes(lines: readonly string[]): string[] {
  const body = nonBlank(lines)
  return body.length > 0 && body.every(line => READ_PREFIX.test(line)) ? lines.map(line => line.replace(READ_PREFIX, '')) : [...lines]
}

function indentOf(line: string): string {
  return /^[ \t]*/.exec(line)?.[0] ?? ''
}

/**
 * Re-indent replacement lines so they sit where the matched block sits: the indentation the
 * model gave the first line of `old` becomes the indentation the file has on its first line.
 * @param replacement - the replacement lines as the model wrote them.
 * @param modelIndent - indentation of the model's first non-blank old line.
 * @param fileIndent - indentation of the matching file line.
 * @returns the replacement lines carrying the file's indentation.
 */
function reindent(replacement: readonly string[], modelIndent: string, fileIndent: string): string[] {
  if (modelIndent === fileIndent) return [...replacement]
  return replacement.map(line => (line.startsWith(modelIndent) ? fileIndent + line.slice(modelIndent.length) : line))
}

/**
 * Find the one block of whole lines in `content` equal to `oldString` once each line is trimmed,
 * and replace it. Applies only to a multi-line `oldString`, because a single line cannot be told
 * apart from a fragment of a longer line.
 * @param content - LF-normalized file content.
 * @param oldString - LF-normalized text the model asked to replace.
 * @param newString - LF-normalized replacement text.
 * @returns the edited content, or undefined when the block is absent or not unique.
 */
export function repairEdit(content: string, oldString: string, newString: string): RepairedEdit | undefined {
  const asked = stripReadPrefixes(oldString.replace(/\n$/, '').split('\n'))
  if (asked.length < 2 || nonBlank(asked).length === 0) return undefined
  const askedKeys = asked.map(line => line.trim())
  const lines = content.split('\n')
  let found = -1
  for (let start = 0; start + asked.length <= lines.length; start += 1) {
    if (askedKeys.every((key, offset) => (lines[start + offset] as string).trim() === key)) {
      if (found !== -1) return undefined
      found = start
    }
  }
  if (found === -1) return undefined
  const first = asked.findIndex(line => line.trim() !== '')
  const replacement = reindent(
    stripReadPrefixes(newString.replace(/\n$/, '').split('\n')),
    indentOf(asked[first] as string),
    indentOf(lines[found + first] as string),
  )
  const kept = [...lines.slice(0, found), ...replacement, ...lines.slice(found + asked.length)]
  return { content: kept.join('\n') }
}
