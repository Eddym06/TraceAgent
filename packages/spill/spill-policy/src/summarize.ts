/**
 * Model-written summaries of oversized tool output.
 *
 * Instead of cutting a large result to its head and tail, the same model that
 * runs the session reads the whole output together with what the call was
 * meant to do, and writes a short factual summary. Only that summary reaches
 * the conversation; the full text stays in the spill artifact.
 * @module @eddym06/traceagent-spill-policy/summarize
 */

import type { Context } from '@eddym06/cordis'
import { BlockAssembler, createUserMessage } from '@eddym06/traceagent-llm'
import type { GenerateOptions } from '@eddym06/traceagent-llm'

/** Structural view of the agent fields the summarizer reads. */
export interface SummarizerAgent {
  readonly options?: { readonly provider?: string; readonly model?: string }
  readonly session: { readonly header: { readonly id: string } }
}

/** Input bytes handed to the model; longer output is sampled head, middle and tail. */
export const MAX_SUMMARY_INPUT_BYTES = 400_000
/** Words a summary of the smallest output may use. */
const MIN_SUMMARY_WORDS = 100
/** Words per square root of a kilobyte of output; 20 KB asks for about 150 words and 100 KB for about 340. */
const WORDS_PER_ROOT_KB = 34

/**
 * How many words the summary of an output of this size may use: it grows with the square root of the size, since
 * a long output repeats more than it varies.
 * @param bytes - size of the output being summarized.
 * @param maxWords - the most words any summary may use.
 * @returns the word allowance.
 */
export function summaryWords(bytes: number, maxWords: number): number {
  return Math.min(maxWords, Math.max(MIN_SUMMARY_WORDS, Math.round(WORDS_PER_ROOT_KB * Math.sqrt(bytes / 1024))))
}

/**
 * Output tokens that hold a summary of `words` words with room for bullets and non-English text.
 * @param words - the word allowance.
 * @returns the token limit for the request.
 */
export function summaryTokens(words: number): number {
  return Math.ceil(words * 2.5) + 100
}

function systemPrompt(words: number): string {
  return [
    'You condense the output of a tool call for the engineer who ran it.',
    'Write a factual summary in the language of the output or the task. Keep what matters for the next decision:',
    'errors and their messages, failing test or check names, counts and totals, file paths, exit status, and any value the task asked for.',
    'Say plainly if the run succeeded or failed. Do not invent anything and do not give advice.',
    'The lines that report failures are attached to your summary in full, so do not list them one by one:',
    'say how many there are, what kinds, and what they have in common.',
    `Stay under ${String(words)} words and use short bullet lines.`,
  ].join(' ')
}

/**
 * Sample an over-long text: its beginning, middle and end, marking the gaps.
 * @param text - the full output.
 * @param limit - byte budget for the sample.
 * @returns the text unchanged when it fits, otherwise a three-part sample.
 */
export function sampleForSummary(text: string, limit: number = MAX_SUMMARY_INPUT_BYTES): string {
  if (Buffer.byteLength(text, 'utf8') <= limit) return text
  const part = Math.floor(limit / 3)
  const chars = Math.max(1, Math.floor(part / 2))
  const middle = Math.floor(text.length / 2)
  return [
    text.slice(0, chars * 2),
    '\n[... output omitted ...]\n',
    text.slice(middle - chars, middle + chars),
    '\n[... output omitted ...]\n',
    text.slice(-chars * 2),
  ].join('')
}

/**
 * Ask the session's own model for a summary.
 * @param ctx - the plugin context carrying `ctx.llm`.
 * @param agent - the calling agent, which supplies the model route.
 * @param toolName - the tool that produced the output.
 * @param purpose - what the call was meant to do (its arguments, rendered).
 * @param text - the complete output.
 * @param maxWords - the most words any summary may use; the allowance for this output is derived from it.
 * @param signal - cancellation.
 * @returns the summary, or undefined when no route exists, the call failed, or nothing came back.
 */
export async function summarizeOutput(
  ctx: Context,
  agent: SummarizerAgent | undefined,
  toolName: string,
  purpose: string,
  text: string,
  maxWords: number,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const provider = agent?.options?.provider
  const model = agent?.options?.model
  if (agent === undefined || provider === undefined || provider === '' || model === undefined || model === '') return undefined
  // `llm` is optional here and not injected, so it is read through `get`: the `ctx.llm` property would throw.
  const llm = ctx.get('llm')
  if (llm === undefined) return undefined
  const prompt = `Tool: ${toolName}\nWhat the call was meant to do:\n${purpose}\n\nOutput:\n${sampleForSummary(text)}`
  const words = summaryWords(Buffer.byteLength(text, 'utf8'), maxWords)
  const options: GenerateOptions = {
    provider,
    model,
    messages: [createUserMessage({
      content: [{ type: 'text', text: prompt }],
      source: { kind: 'plugin', plugin: 'ta-spill-policy' },
    })],
    system: systemPrompt(words),
    maxTokens: summaryTokens(words),
    sessionId: agent.session.header.id as never,
    purpose: 'tool-output-summary',
    ...signal === undefined ? {} : { signal },
  }
  try {
    const assembler = new BlockAssembler()
    for await (const chunk of llm.stream(options)) assembler.push(chunk)
    const summary = assembler.blocks()
      .filter((block): block is Extract<ReturnType<BlockAssembler['blocks']>[number], { type: 'text' }> => block.type === 'text')
      .map(block => block.text)
      .join('\n')
      .trim()
    return summary === '' ? undefined : summary
  } catch (error: unknown) {
    ctx.logger.warn(`spill-policy: output summary failed: ${String(error)}; falling back to a preview`)
    return undefined
  }
}

/**
 * A review reminder appended to a summary of work that may still be running, so
 * a summarized read is never mistaken for the whole story.
 * @param toolName - the tool whose output was summarized.
 * @returns the extra line, or an empty string for tools that are finished when they return.
 */
export function reviewHint(toolName: string): string {
  if (toolName === 'job_output') {
    return '\nReview: this summarizes only what the job printed since your last read. If it is still running, read it again with job_output after a few minutes; it will also remind you on a schedule.'
  }
  return ''
}
