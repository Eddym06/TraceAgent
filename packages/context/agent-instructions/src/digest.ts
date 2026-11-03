/**
 * Content identity for workspace instruction duplicate suppression.
 *
 * @module @eddym06/traceagent-agent-instructions/digest
 */

import { createHash } from 'node:crypto'

/**
 * Compute the content identity used across instruction loading and session state.
 * @param content - exact UTF-8 instruction text.
 * @returns lowercase SHA-1 digest in hexadecimal form.
 */
export function instructionContentSha1(content: string): string {
  return createHash('sha1').update(content).digest('hex')
}

/**
 * Compute the whitespace-insensitive identity used for per-directory duplicate
 * suppression. Leading and trailing whitespace is trimmed before hashing so a
 * symlinked or byte-copied sibling that differs only by surrounding whitespace
 * still collapses to a single rendered file.
 * @param content - exact UTF-8 instruction text.
 * @returns SHA-1 digest of the trimmed content.
 */
export function trimmedInstructionDigest(content: string): string {
  return instructionContentSha1(content.trim())
}

/**
 * Compute the line identities used for near-duplicate suppression. Blank lines
 * and surrounding whitespace are ignored; each distinct line is kept once as a
 * short digest, so the session cache never retains instruction prose.
 * @param content - exact UTF-8 instruction text.
 * @returns distinct digests of the non-blank, trimmed lines.
 */
export function instructionLineDigests(content: string): string[] {
  const digests = new Set<string>()
  for (const line of content.split(/\r?\n/)) {
    const text = line.trim()
    if (text !== '') digests.add(instructionContentSha1(text).slice(0, 12))
  }
  return [...digests]
}

/**
 * Decide whether a file only restates an earlier sibling with a few lines changed.
 * @param lines - {@link instructionLineDigests} of the candidate.
 * @param kept - line digests of the siblings already retained in the directory.
 * @param threshold - fraction of the candidate's lines that must already be retained; 0 disables.
 * @returns true when at least `threshold` of the candidate's distinct lines are already retained.
 */
export function isNearDuplicate(lines: readonly string[], kept: ReadonlySet<string>, threshold: number): boolean {
  if (threshold <= 0 || lines.length === 0) return false
  const shared = lines.filter(line => kept.has(line)).length
  return shared / lines.length >= threshold
}
