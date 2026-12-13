/**
 * Model-facing `propose_next_actions` tool.
 *
 * The tool records one optional next step for the turn and returns at once: no
 * answer is awaited, so the turn closes with normal assistant output. A chosen
 * action reaches the model later as an ordinary user message carrying that
 * action's `prompt`; a declined offer sends nothing.
 *
 * @module @eddym06/traceagent-tool-next-actions
 */

import type { Context } from '@eddym06/cordis'
import { defineTool } from '@eddym06/traceagent-tools'

export const name = 'tool-next-actions'
export const inject = ['tools']

/** Choices one offer may carry, recommended action first. */
const MAX_ACTIONS = 3
/** Longest accepted question, in characters. */
const MAX_QUESTION = 240
/** Longest accepted detail line, in characters. */
const MAX_DETAIL = 500
/** Longest accepted action label, in characters. */
const MAX_LABEL = 48
/** Longest accepted action prompt, in characters. */
const MAX_PROMPT = 1000

const description = 'Offer the user an optional end-of-turn follow-up card after you have finished the requested work. '
  + 'Offer it by default when the turn created, built, or changed something (an app, page, feature, fix, or document) and a concrete next step remains that one click can start: improve a specific weak spot you noticed, add a missing feature, write tests, or prepare it for release. '
  + 'Skip it for plain answers, explanations, trivial edits, and when nothing useful remains. '
  + 'Never use this to ask a question, request clarification, confirm a decision, or pause mid-task: use ask_user_question for all questions and user decisions. '
  + 'Call it at most once, as the very last call of a completed turn. '
  + 'Each action\'s prompt is a new standalone user message sent if clicked, not an answer to a question.'

/** One validated action of the offer. */
export interface NextActionArguments {
  /** Button text the user chooses. */
  label: string
  /** Message sent when the user chooses this action; absent on a decline. */
  prompt?: string
  /** Whether choosing this action only dismisses the offer. */
  decline?: boolean
}

/** Validated offer recorded by one call. */
export interface NextActionsArguments {
  /** The choice offered, phrased as a next step. */
  question: string
  /** What the step changes, or why it is worth doing. */
  detail?: string
  /** Choices, recommended action first. */
  actions: NextActionArguments[]
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(`propose_next_actions: ${field} must be a string`)
  const trimmed = value.trim()
  if (trimmed === '') throw new Error(`propose_next_actions: ${field} must not be empty`)
  return trimmed
}

function bounded(value: string, field: string, limit: number): string {
  if (value.length > limit) {
    throw new Error(`propose_next_actions: ${field} is ${value.length} characters; the limit is ${limit}`)
  }
  return value
}

/** Cut a label to the button limit without splitting a surrogate pair. */
function shortLabel(value: string): string {
  if (value.length <= MAX_LABEL) return value
  return `${value.slice(0, MAX_LABEL - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`
}

/**
 * Validate the model-supplied offer. A long label is cut to fit, and a field the
 * offer does not use is ignored; other limits reject the call.
 * @param args - raw model arguments.
 * @returns the offer every consumer renders.
 */
export function readNextActions(args: unknown): NextActionsArguments {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    throw new Error('propose_next_actions: arguments must be an object')
  }
  const record = args as Record<string, unknown>
  const question = bounded(text(record.question, 'question'), 'question', MAX_QUESTION)
  const detail = record.detail === undefined
    ? undefined
    : bounded(text(record.detail, 'detail'), 'detail', MAX_DETAIL)
  if (!Array.isArray(record.actions) || record.actions.length === 0) {
    throw new Error('propose_next_actions: actions must be a non-empty array')
  }
  if (record.actions.length > MAX_ACTIONS) {
    throw new Error(`propose_next_actions: at most ${String(MAX_ACTIONS)} actions; received ${String(record.actions.length)}`)
  }
  const actions = record.actions.map((entry: unknown, index): NextActionArguments => {
    const field = `actions[${String(index)}]`
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(`propose_next_actions: ${field} must be an object`)
    }
    const action = entry as Record<string, unknown>
    const label = shortLabel(text(action.label, `${field}.label`))
    const decline = action.decline === true
    if (decline) return { label, decline }
    const prompt = bounded(text(action.prompt, `${field}.prompt`), `${field}.prompt`, MAX_PROMPT)
    return { label, prompt }
  })
  return { question, ...detail === undefined ? {} : { detail }, actions }
}

/**
 * Register the tool on the session's tool registry.
 * @param ctx - session context carrying `ctx.tools`.
 */
export function apply(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'propose_next_actions',
    description,
    parameters: {
      question: {
        type: 'string',
        required: true,
        description: 'Short heading for the optional follow-up suggestion (one line, no restatement of finished work). Not for questions that block the current task.',
      },
      detail: {
        type: 'string',
        description: 'Optional one or two sentences naming what the step changes: the paths it touches, or what it costs.',
      },
      actions: {
        type: 'array',
        required: true,
        description: 'One to three choices, recommended first. A decline choice only dismisses the offer.',
        items: {
          type: 'object',
          additionalProperties: true,
          properties: {
            label: {
              type: 'string',
              required: true,
              description: 'Short choice text the user reads and picks, such as "Yes, create it".',
            },
            prompt: {
              type: 'string',
              description: 'The complete message the user sends by choosing this action. Omitted on a decline action.',
            },
            decline: {
              type: 'boolean',
              description: 'Whether choosing this action only dismisses the offer and sends nothing.',
            },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          shown: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    execute(args) {
      readNextActions(args)
      return Promise.resolve({ shown: true })
    },
  }))
}
