/**
 * Model-facing presentation shared by the tools that drive a PTY: a send that
 * settled because a foreground program, not the session's shell, reads input.
 * @module @eddym06/traceagent-terminal/input-request
 */

import type { TerminalSendResult } from './types.ts'

/** Longest prompt line, in code points, quoted back to the model. */
export const INPUT_REQUEST_LINE_MAX = 160

/** A foreground program's pending terminal read, as the model sees it. */
export interface TerminalInputRequest {
  /** Last non-blank output line before the read, trimmed and bounded; empty when nothing was printed. */
  line: string
}

const LINE_BREAK = /\r\n|\r|\n/
// Sanitized output should hold no controls, but a quoted line must never carry one.
const CONTROL = /\p{Cc}/gu

function lastLine(output: string): string {
  const lines = output.split(LINE_BREAK)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = (lines[index] as string).replace(CONTROL, ' ').trim()
    if (line.length === 0) continue
    const chars = Array.from(line)
    return chars.length <= INPUT_REQUEST_LINE_MAX
      ? line
      : `${chars.slice(0, INPUT_REQUEST_LINE_MAX - 1).join('')}…`
  }
  return ''
}

/**
 * Describe the program input a settled send is waiting on.
 * @param result - the settled send's wait reason and input owner.
 * @param output - the output the caller shows with the result, oldest first.
 * @returns the pending read, or undefined unless a foreground program owns it.
 */
export function inputRequestOf(
  result: Pick<TerminalSendResult, 'waitReason' | 'inputOwner'>,
  output: string,
): TerminalInputRequest | undefined {
  if (result.waitReason !== 'stdin_read' || result.inputOwner !== 'program') return undefined
  return { line: lastLine(output) }
}

/**
 * Render one pending program read as a single model-facing line.
 * @param request - the read {@link inputRequestOf} described.
 * @param nextStep - the calling tool's own instruction for answering or leaving it.
 * @returns a bracketed notice that quotes the prompt line.
 */
export function renderInputRequest(request: TerminalInputRequest, nextStep: string): string {
  const what = request.line.length === 0
    ? 'A program is waiting for terminal input and printed no prompt.'
    : `A program is waiting for terminal input. Its last line: ${JSON.stringify(request.line)}.`
  return `[input requested] ${what} ${nextStep}`
}
