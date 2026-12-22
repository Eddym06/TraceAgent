/**
 * Text the person pasted rather than typed. Long pastes are wrapped in
 * `<pasted_content>` when the message is sent, so the model reads them as
 * material and the transcript can fold them.
 */

const OPEN = '<pasted_content>'
const CLOSE = '</pasted_content>'
/** A shorter paste (a link, a name, one command) is part of what the person says. */
const MIN_CHARS = 300
const MIN_LINES = 5
const REMEMBERED = 20

const remembered: string[] = []

/** One run of a sent message: the person's own words, or a block they pasted. */
export interface PastedSegment {
  /** Whether the run came from the clipboard. */
  readonly pasted: boolean
  /** The run without its tags. */
  readonly text: string
}

/**
 * Record one clipboard insertion.
 * @param text - the plain text the clipboard delivered.
 */
export function rememberPaste(text: string): void {
  const clean = text.replaceAll('\r\n', '\n').trim()
  if (clean.length < MIN_CHARS && clean.split('\n').length < MIN_LINES) return
  remembered.push(clean)
  if (remembered.length > REMEMBERED) remembered.shift()
}

/**
 * Wrap every remembered paste that the outgoing text still contains unchanged.
 * A block the person edited after pasting counts as their own words.
 * @param text - the composer text about to be sent.
 * @returns the text with pasted blocks tagged.
 */
export function markPasted(text: string): string {
  let out = text
  for (const paste of [...remembered].sort((a, b) => b.length - a.length)) {
    const at = out.indexOf(paste)
    if (at < 0) continue
    // Already inside a tagged block.
    if (out.lastIndexOf(OPEN, at) > out.lastIndexOf(CLOSE, at)) continue
    const body = paste.replaceAll(CLOSE, '</pasted_content >')
    out = `${out.slice(0, at)}${OPEN}\n${body}\n${CLOSE}${out.slice(at + paste.length)}`
  }
  return out
}

/**
 * Split a sent message into typed and pasted runs.
 * @param text - message text, tagged or not.
 * @returns the runs in order; empty typed runs are dropped.
 */
export function splitPasted(text: string): readonly PastedSegment[] {
  const segments: PastedSegment[] = []
  const pattern = /<pasted_content>\n?([\s\S]*?)\n?<\/pasted_content>/gu
  let end = 0
  const typed = (raw: string): void => {
    if (raw.trim() !== '') segments.push({ pasted: false, text: raw.replace(/^\n+|\n+$/gu, '') })
  }
  for (const match of text.matchAll(pattern)) {
    typed(text.slice(end, match.index))
    segments.push({ pasted: true, text: match[1] as string })
    end = match.index + match[0].length
  }
  typed(text.slice(end))
  return segments
}
