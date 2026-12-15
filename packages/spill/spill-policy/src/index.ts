/**
 * The spill-policy PLUGIN: a `tools/post-execute` result transformer that keeps
 * oversized plain-text tool results out of the model's context. When a final
 * result's UTF-8 size exceeds `maxInlineBytes`, it saves the FULL text to a
 * session-scoped spill artifact (`ctx.spillStore`) and replaces the
 * model-facing result with a bounded head/tail preview plus the backend's
 * locator and retrieval guidance.
 *
 * For the tools in `terminalTools` it also folds repeated lines, counting lines,
 * and redrawn progress lines (`collapseRepeatedLines`, `collapseCounterRuns`,
 * `collapseCarriageReturns`) and, above `summarizeAboveBytes`, replaces the
 * result with a model-written summary and the output's last lines.
 *
 * It registers NO service and owns NO storage or preview mechanics: preview is
 * `@eddym06/traceagent-output-retention` (`TextRetainer`), storage is `ctx.spillStore`.
 * The policy only decides WHEN to spill and composes the notice.
 *
 * A second arm applies the SAME cap to the durable log: the
 * `tools/ptc-dispatch-log` waterfall bounds the `tool/ptc-dispatch` event's
 * copy of an oversized `run_code` sub-call result (the program's value is
 * untouched; UIs and replay read the full text through the spill artifact).
 *
 * ## Deliberately narrow
 *
 * - Omitted `maxInlineBytes` ⇒ the plugin registers nothing (a true no-op).
 * - Plain-text results only: a result carrying any non-text block is left
 *   untouched (the policy knows only the final formatted text, not tool
 *   internals).
 * - Nested composite calls skip the MODEL-facing arm; their durable log copy
 *   is bounded by the dispatch-log arm instead.
 * - Accepted value replacements pass through for registry revalidation and
 *   rendering; this presentation policy cannot also replace content in the
 *   same mutually exclusive decision.
 * - `read` is skipped by the model-facing arm to avoid a
 *   `read → spill → read again` loop; the dispatch-log arm bounds `read`
 *   sub-calls too (a log copy is not model context, and `read` is precisely
 *   the tool that produces huge logs).
 * - Best-effort: no session owner, no `ctx.spillStore` backend, or a save
 *   failure ⇒ log and return the original result. A spill failure must NEVER
 *   turn a successful tool call into an `isError` or hide the inline result.
 *
 * It COMPOSES with other post-execute listeners: its prepended listener
 * delegates via `next()` and bounds the resulting content projection, so
 * tool-owned asynchronous projection runs before generic bounding, a hook that
 * replaced content still has its replacement bounded, and value replacements
 * and `block` decisions pass through unchanged.
 *
 * @module @eddym06/traceagent-spill-policy
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { ContentBlock } from '@eddym06/traceagent-llm'
import { TextRetainer } from '@eddym06/traceagent-output-retention'
import type { Omitted } from '@eddym06/traceagent-output-retention'
import type { SaveTextSpill, SpillRef } from '@eddym06/traceagent-spill'
import type { SessionId } from '@eddym06/traceagent-session'
import type { ToolCallId } from '@eddym06/traceagent-llm'
import type { PostToolDecision, ToolExecution } from '@eddym06/traceagent-tools'
import type { SpillPolicyExec } from './types.ts'
import { formatSpillNotice } from './notice.ts'
import { summarizeOutput, reviewHint } from './summarize.ts'
import { foldTerminalOutput } from './collapse.ts'
import { failureLines } from './failures.ts'
import type {} from '@eddym06/traceagent-system-prompt'

export type { SpillPolicyExec } from './types.ts'

/** Plugin config. */
export interface Config {
  /**
   * The model-facing context cap for a plain-text tool result, in UTF-8 bytes.
   * Omitted disables the policy entirely (no-op). When set, a result larger than
   * this is spilled and replaced with a preview derived from this same budget.
   */
  maxInlineBytes?: number
  /**
   * Terminal results larger than this, and any result larger than
   * `maxInlineBytes`, are summarized by the calling agent's model when the full
   * text could be saved first. Falls back to the inline content or the preview
   * when the summarizer is unavailable or fails.
   * Must be ≤ maxInlineBytes when both are set.
   */
  summarizeAboveBytes?: number
  /** Bytes of the output's last lines kept verbatim after a summary. */
  summaryTailBytes?: number
  /** Most bytes of failure lines, each with its line number, kept verbatim in a terminal result that is summarized or cut. 0 keeps none. */
  failureLinesBytes?: number
  /** Shortest run of identical lines folded into one line with a count. Omitted disables folding. */
  collapseRepeatedLines?: number
  /** Shortest run of lines that count up by one, folded into one line reading `(first..last)`. Omitted disables folding. */
  collapseCounterRuns?: number
  /** Shortest run of lines that differ only in their numbers, folded into one line with the ranges. Lossy. Omitted disables folding. */
  collapseSimilarLines?: number
  /** Shortest list of paths whose shared directories become `…/` between its first and last path. Omitted disables folding. */
  collapsePathPrefixes?: number
  /** Most words a summary may use; smaller outputs get fewer. */
  summaryMaxWords?: number
  /** Keep only the last frame of a line redrawn with carriage returns. */
  collapseCarriageReturns?: boolean
  /** Tools whose output is terminal output: folded, and summarized above `summarizeAboveBytes`. */
  terminalTools?: string[]
}

/** Cordis plugin name used by loader diagnostics. */
export const name = 'spill-policy'

/** Require the tool registry (its `tools/post-execute` waterfall is the extension point we transform). */
export const inject = ['tools']

export const Config: z<Config> = z.object({
  maxInlineBytes: z.number(),
  summarizeAboveBytes: z.number(),
  summaryTailBytes: z.number().default(2000),
  failureLinesBytes: z.number().default(8000),
  collapseRepeatedLines: z.number(),
  collapseCounterRuns: z.number(),
  collapseSimilarLines: z.number(),
  collapsePathPrefixes: z.number(),
  summaryMaxWords: z.number().default(700),
  collapseCarriageReturns: z.boolean().default(false),
  terminalTools: z.array(z.string()).default(['bash', 'pwsh', 'job_output', 'terminal_send', 'terminal_read']),
})

/** All-text content flattened to one UTF-8 string, or `undefined` if any block is non-text. */
function flattenPlainText(content: ContentBlock[]): string | undefined {
  let text = ''
  for (const block of content) {
    if (block.type !== 'text') return undefined
    text += block.text
  }
  return text
}

/** The owning session id, or `undefined` for a call with no agent (a direct/test call). */
function ownerSessionId(exec: ToolExecution): SessionId | undefined {
  return (exec as SpillPolicyExec).agent?.session.header.id
}

/** Build the bounded head/tail preview for `text`, splitting `budget` bytes across the two ends. */
function preview(text: string, budget: number): { text: string; omitted: Omitted } {
  const headBytes = Math.ceil(budget / 2)
  const tailBytes = Math.floor(budget / 2)
  const retainer = new TextRetainer({ kind: 'headTail', headBytes, tailBytes })
  retainer.push(text)
  const kept = retainer.finish()
  return { text: kept.text, omitted: kept.omittedBytes }
}

/** The last whole lines of `text` within `bytes`, so a summary never hides how the output ended. */
function lastLines(text: string, bytes: number): string {
  const lines = text.replace(/\s+$/, '').split('\n')
  let start = lines.length
  let size = 0
  while (start > 0) {
    size += Buffer.byteLength(lines[start - 1] as string, 'utf8') + 1
    if (size > bytes) break
    start -= 1
  }
  return lines.slice(start).join('\n')
}

export function apply(ctx: Context, config: Config): void {
  const maxInlineBytes = config.maxInlineBytes
  const minRun = config.collapseRepeatedLines
  const counterRun = config.collapseCounterRuns
  const similarRun = config.collapseSimilarLines
  const pathRun = config.collapsePathPrefixes
  const carriageReturns = config.collapseCarriageReturns === true
  const fold = {
    ...minRun === undefined ? {} : { repeatedRun: minRun },
    ...counterRun === undefined ? {} : { counterRun },
    ...similarRun === undefined ? {} : { similarRun },
    ...pathRun === undefined ? {} : { pathRun },
    carriageReturns,
  }
  const folding = minRun !== undefined || counterRun !== undefined || similarRun !== undefined || pathRun !== undefined || carriageReturns
  const terminalTools = new Set(config.terminalTools)
  const tailBytes = config.summaryTailBytes as number
  const failureBytes = config.failureLinesBytes as number
  if (!Number.isInteger(failureBytes) || failureBytes < 0) {
    throw new Error(`spill-policy: failureLinesBytes must be a non-negative integer (got ${failureBytes})`)
  }
  for (const [field, value] of [['collapseRepeatedLines', minRun], ['collapseCounterRuns', counterRun], ['collapseSimilarLines', similarRun], ['collapsePathPrefixes', pathRun]] as const) {
    if (value !== undefined && (!Number.isInteger(value) || value < 2)) {
      throw new Error(`spill-policy: ${field} must be an integer of at least 2 (got ${value})`)
    }
  }
  if (folding) {
    ctx.inject(['systemPrompt'], (promptCtx) => {
      promptCtx.systemPrompt.section({
        name: 'tool:output-repeats',
        order: promptCtx.systemPrompt.getSectionOrder('TOOL_OUTPUT_REPEATS'),
        text: ({ scope }) => [...terminalTools].some(tool => promptCtx.tools.get(tool, scope) !== undefined)
          ? [
            'TraceAgent shortens repetitive terminal output; the program did not print these marks, so do not search files for them or copy them into code.',
            ...minRun === undefined ? [] : ['A line ending in (Nx) is that line printed N times in a row: "Save checkpoint (4x)" is four identical lines.'],
            ...counterRun === undefined ? [] : ['A line holding (a..b) is the same line printed once for each number from a to b: "Cleaning (1..40)/40" is "Cleaning 1/40" through "Cleaning 40/40".'],
            ...similarRun === undefined ? [] : ['A line ending in (Nx, varying: name low–high) stands for N lines like it whose numbers moved within those ranges; the line shown is the first of them and the order of the values is not kept.'],
            ...pathRun === undefined ? [] : ['In a list of paths, a path starting with …/ shares its leading directories with the full paths that open and close that list.'],
            ...carriageReturns ? ['A progress line that was redrawn in place shows only its last state.'] : [],
          ].join(' ')
          : '',
      })
    })
  }
  // With neither a cap nor folding there is nothing to transform.
  if (maxInlineBytes === undefined && !folding) return
  // Validate at LOAD, not per call: a negative/fractional cap would reach
  // TextRetainer's assertBudget and throw, turning every oversized-result call
  // into an isError. A bad config must fail the deployment, not the tool.
  if (maxInlineBytes !== undefined && (!Number.isInteger(maxInlineBytes) || maxInlineBytes < 0)) {
    throw new Error(`spill-policy: maxInlineBytes must be a non-negative integer (got ${maxInlineBytes})`)
  }
  const summarizeAboveBytes = config.summarizeAboveBytes
  if (summarizeAboveBytes !== undefined) {
    if (!Number.isInteger(summarizeAboveBytes) || summarizeAboveBytes < 0) {
      throw new Error(`spill-policy: summarizeAboveBytes must be a non-negative integer (got ${summarizeAboveBytes})`)
    }
    if (maxInlineBytes !== undefined && summarizeAboveBytes > maxInlineBytes) {
      throw new Error(`spill-policy: summarizeAboveBytes (${summarizeAboveBytes}) must be ≤ maxInlineBytes (${maxInlineBytes})`)
    }
  }
  // Folding alone leaves every size uncapped.
  const cap: number = maxInlineBytes ?? Number.POSITIVE_INFINITY

  /** Save the full text, or `undefined` when there is no owner or backend, or the save failed. */
  async function saveFull(
    text: string,
    sessionId: SessionId | undefined,
    toolName: string,
    callId: ToolCallId,
    label: 'result' | 'dispatch',
  ): Promise<SpillRef | undefined> {
    if (sessionId === undefined) {
      ctx.logger.warn(`spill-policy: no session owner for ${toolName} ${label}; keeping the inline content`)
      return undefined
    }
    const spillStore = ctx.get('spillStore')
    if (!spillStore) {
      ctx.logger.warn('spill-policy: no ctx.spillStore backend loaded; keeping the inline content')
      return undefined
    }
    const save: SaveTextSpill = {
      owner: { sessionId },
      source: { kind: 'tool', toolName, callId, label },
      suggestedName: `${toolName}.txt`,
      content: text,
    }
    try {
      return await spillStore.saveText(save)
    } catch (error: unknown) {
      // Best-effort: a storage failure (permissions, ENOSPC, backend down) must
      // never fail the call or hide the content — keep the original inline.
      ctx.logger.warn(`spill-policy: saveText failed for ${toolName}: ${String(error)}; keeping the inline content`)
      return undefined
    }
  }

  /**
   * Build the bounded replacement (preview + notice) for an already saved
   * `text`, or return `undefined` when no replacement fits within the cap.
   * Shared verbatim by the model-facing post-execute arm and the durable
   * dispatch-log arm so both produce byte-identical projections.
   */
  function previewReplacement(
    text: string,
    totalBytes: number,
    ref: SpillRef,
    toolName: string,
    failures = '',
  ): string | undefined {
    // Reserve the notice's byte cost INSIDE maxInlineBytes so the replacement
    // (preview + blank line + notice) never exceeds the documented cap — a naive
    // preview that spent the whole budget then appended the notice could be
    // larger than the cap, and for a marginally-over result even larger than the
    // original. The reservation uses a notice priced at the worst-case omission
    // count (the full byte total): its digit count bounds the real count's, so
    // the reserved size is a safe upper bound and the final notice is never
    // longer than what we reserved. `\n\n` is the 2-byte join.
    const failureBlock = failures === '' ? '' : `${failures}\n\n`
    const reserve = Buffer.byteLength(formatSpillNotice({ kind: 'exact', count: totalBytes }, ref), 'utf8') + 2
      + Buffer.byteLength(failureBlock, 'utf8')
    const previewBudget = Math.max(0, cap - reserve)
    const { text: previewText, omitted } = preview(text, previewBudget)
    const notice = formatSpillNotice(omitted, ref)
    const replacedText = `${previewText.length > 0 ? `${previewText}\n\n` : ''}${failureBlock}${notice}`
    // Invariant: the policy NEVER emits a replacement larger than the cap. When
    // the notice alone exceeds maxInlineBytes (a tiny cap or a long spill root),
    // there is no within-cap replacement, so keep the inline content — spilling
    // would break the advertised cap. (A within-cap replacement is always
    // smaller than the original, which is > cap by the entry condition, so this
    // one check subsumes "not smaller than the original" too. The spill file
    // already written is a harmless orphan; cleanup is deferred.)
    if (Buffer.byteLength(replacedText, 'utf8') > cap) {
      ctx.logger.warn(`spill-policy: spill notice for ${toolName} exceeds maxInlineBytes; keeping the inline content`)
      return undefined
    }
    return replacedText
  }

  ctx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    // Delegate first so a downstream listener (e.g. a hook) settles the result;
    // we bound whatever it accepted. A block passes through — spill only shapes
    // accepted plain-text results, never corrective feedback.
    const decision = await next()
    // Skip `read` to avoid a read → spill → read again loop.
    if (decision.kind !== 'accept' || Object.hasOwn(decision, 'value')
      || exec.parent !== undefined || exec.name === 'read') return decision

    const content = decision.content ?? result.content
    const original = flattenPlainText(content)
    if (original === undefined) return decision
    const terminal = terminalTools.has(exec.name)
    const text = terminal && folding ? foldTerminalOutput(original, fold) : original
    const totalBytes = Buffer.byteLength(text, 'utf8')
    const replace = (replacement: string): PostToolDecision => ({
      kind: 'accept',
      content: [{ type: 'text', text: replacement }],
      ...decision.additionalContexts ? { additionalContexts: decision.additionalContexts } : {},
    })
    // Folding loses nothing, so it stands on its own when no size rule applies.
    const unsized = (): PostToolDecision => text === original ? decision : replace(text)
    const summarize = summarizeAboveBytes !== undefined && totalBytes > summarizeAboveBytes
      && (terminal || totalBytes > cap)
    if (!summarize && totalBytes <= cap) return unsized()

    // Failure lines come from the original, so their numbers match the saved file the model can read.
    const failures = terminal ? failureLines(original, failureBytes) : { text: '', shown: 0, total: 0 }
    const failureBlock = failures.total === 0
      ? ''
      : `Lines that report a failure, verbatim (${String(failures.shown)} of ${String(failures.total)}; Lnnn is the line in the full output):\n${failures.text}`
        + (failures.shown < failures.total ? `\n... ${String(failures.total - failures.shown)} more failure lines are in the full output` : '')
    // The full text is saved before anything is left out of the result.
    const ref = await saveFull(original, ownerSessionId(exec), exec.name, exec.callId, 'result')
    if (ref === undefined) return unsized()
    if (summarize) {
      const agent = (exec as SpillPolicyExec).agent
      const purpose = `${exec.name} call with arguments: ${JSON.stringify(exec.arguments).slice(0, 2000)}`
      const summary = await summarizeOutput(ctx, agent, exec.name, purpose, text, config.summaryMaxWords as number, exec.signal)
      if (summary !== undefined) {
        // The last lines close the result, so exit-status markers stay where readers of the log look for them.
        const summarized = `[AI summary of ${String(totalBytes)} bytes of output; full text: ${ref.locator}]\n${summary}${reviewHint(exec.name)}`
          + (failureBlock === '' ? '' : `\n\n${failureBlock}`)
          + `\n\nFull output stored at: ${ref.locator}. ${ref.retrievalHint}`
          + `\n\nLast lines of the output, verbatim:\n${lastLines(text, tailBytes)}`
        if (Buffer.byteLength(summarized, 'utf8') <= cap) return replace(summarized)
      }
    }
    if (totalBytes <= cap) return unsized()
    const replacedText = previewReplacement(text, totalBytes, ref, exec.name, failureBlock)
    return replacedText === undefined ? unsized() : replace(replacedText)
  }, { prepend: true })

  // The durable-log arm: bound the `tool/ptc-dispatch` event's copy of an
  // oversized sub-call result the same way the model-facing arm bounds an
  // outer result. The program's returned value is untouched (it already
  // crossed the worker boundary whole); only the session log's copy shrinks
  // to preview + locator, so replay and UIs read the full text through the
  // spill artifact exactly as they do for spilled native results.
  ctx.on('tools/ptc-dispatch-log', async (dispatch, next): Promise<ContentBlock[]> => {
    const content = await next()
    // `read` sub-calls spill too: the log copy is not model context, so the
    // read → spill → read-again loop the post-execute arm avoids cannot
    // happen here, and read is precisely the tool that produces huge logs.
    const text = flattenPlainText(content)
    if (text === undefined) return content
    const totalBytes = Buffer.byteLength(text, 'utf8')
    if (totalBytes <= cap) return content

    const ref = await saveFull(text, ownerSessionId(dispatch.exec), dispatch.name, dispatch.subCallId, 'dispatch')
    if (ref === undefined) return content
    const replacedText = previewReplacement(text, totalBytes, ref, dispatch.name)
    if (replacedText === undefined) return content
    return [{ type: 'text', text: replacedText }]
  }, { prepend: true })
}
