/** A line includes its trailing delimiter so joins preserve exact content. */
function lines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

interface Hunk { start: number; end: number; replacement: string[] }

function hunks(base: string[], changed: string[]): Hunk[] {
  const rows = base.length + 1
  const cols = changed.length + 1
  const table = new Uint32Array(rows * cols)
  for (let i = base.length - 1; i >= 0; i--) {
    for (let j = changed.length - 1; j >= 0; j--) {
      table[i * cols + j] = base[i] === changed[j]
        ? 1 + (table[(i + 1) * cols + j + 1] as number)
        : Math.max(table[(i + 1) * cols + j] as number, table[i * cols + j + 1] as number)
    }
  }
  const result: Hunk[] = []
  let i = 0
  let j = 0
  let active: Hunk | undefined
  const finish = (): void => {
    if (active !== undefined) result.push(active)
    active = undefined
  }
  while (i < base.length || j < changed.length) {
    if (i < base.length && j < changed.length && base[i] === changed[j]) {
      finish()
      i += 1
      j += 1
    } else if (j < changed.length && (i === base.length
      || (table[i * cols + j + 1] as number) >= (table[(i + 1) * cols + j] as number))) {
      active ??= { start: i, end: i, replacement: [] }
      active.replacement.push(changed[j] as string)
      j += 1
    } else {
      active ??= { start: i, end: i, replacement: [] }
      active.end += 1
      i += 1
    }
  }
  finish()
  return result
}

function overlaps(a: Hunk, b: Hunk): boolean {
  if (a.start === a.end && b.start === b.end) return a.start === b.start
  if (a.start === a.end) return a.start > b.start && a.start < b.end
  if (b.start === b.end) return b.start > a.start && b.start < a.end
  return a.start < b.end && b.start < a.end
}

/**
 * Merge disjoint line edits; null means the same base region was edited incompatibly.
 * @param baseText - common ancestor text.
 * @param destText - text in the destination workspace.
 * @param incomingText - text from the incoming branch.
 * @returns the merged text.
 */
export function mergeText(baseText: string, destText: string, incomingText: string): string | null {
  const base = lines(baseText)
  const dest = lines(destText)
  const incoming = lines(incomingText)
  if (base.length > 4000 || dest.length > 4000 || incoming.length > 4000) return null
  const left = hunks(base, dest)
  const right = hunks(base, incoming)
  for (const a of left) {
    for (const b of right) {
      if (overlaps(a, b) && (a.start !== b.start || a.end !== b.end
        || a.replacement.join('') !== b.replacement.join(''))) return null
    }
  }
  const combined: Hunk[] = [...left]
  for (const b of right) {
    if (!left.some(a => overlaps(a, b))) combined.push(b)
  }
  combined.sort((a, b) => a.start - b.start || a.end - b.end)
  const merged: string[] = []
  let position = 0
  for (const hunk of combined) {
    merged.push(...base.slice(position, hunk.start), ...hunk.replacement)
    position = hunk.end
  }
  merged.push(...base.slice(position))
  return merged.join('')
}

/**
 * Accept only bounded UTF-8 text without NUL; binary and huge files stay conflicted.
 * @param bytes - file contents to decode.
 * @returns the decoded text.
 */
export function decodeText(bytes: Buffer): string | null {
  if (bytes.byteLength > 1024 * 1024 || bytes.includes(0)) return null
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return null }
}
