/**
 * What the user did in the viewer, kept until the agent's next Tool call.
 *
 * The agent is blocked while the user holds the browser, so the first call
 * after they hand it back must learn two things: what changed, and that its
 * previous observation may now be stale.
 * @module @eddym06/traceagent-tool-browser/src/human-actions
 */

/** One interaction the viewer forwarded to the page. */
export interface HumanAction {
  /** Interaction kind. */
  readonly kind: 'click' | 'scroll' | 'type' | 'press'
  /** One-line description, as the viewer timeline shows it. */
  readonly detail: string
  /** Characters typed, for a `type` action. */
  readonly chars?: number
  /** Key name pressed, for a `press` action. */
  readonly key?: string
  /** Page address when the action landed. */
  readonly url: string
}

/** Most runs one report names before summarizing the rest. */
const MAX_RUNS = 5

/** One merged run of consecutive actions of the same kind. */
export interface HumanActionRun {
  readonly kind: HumanAction['kind']
  readonly detail: string
  readonly count: number
  readonly chars: number
  readonly keys: string[]
  readonly url: string
}

/**
 * Merge consecutive actions of one kind into runs.
 * @param actions - recorded interactions, oldest first.
 * @returns runs in recording order; a run of one keeps the original wording.
 */
export function groupHumanActions(actions: readonly HumanAction[]): HumanActionRun[] {
  const runs: HumanActionRun[] = []
  for (const action of actions) {
    const previous = runs.at(-1)
    if (previous !== undefined && previous.kind === action.kind && previous.url === action.url) {
      runs[runs.length - 1] = {
        ...previous,
        count: previous.count + 1,
        chars: previous.chars + (action.chars ?? 0),
        keys: action.key === undefined ? previous.keys : [...previous.keys, action.key],
      }
      continue
    }
    runs.push({
      kind: action.kind,
      detail: action.detail,
      count: 1,
      chars: action.chars ?? 0,
      keys: action.key === undefined ? [] : [action.key],
      url: action.url,
    })
  }
  return runs
}

/**
 * Describe one run as one line.
 * @param run - merged interactions.
 * @returns the line the model reads.
 */
function lineOf(run: HumanActionRun): string {
  const bare = run.detail.replace(/^You /u, '')
  switch (run.kind) {
    case 'type':
      return run.count === 1 ? bare.toLowerCase() : `typed ${String(run.chars)} characters`
    case 'click':
      return run.count === 1 ? bare.toLowerCase() : `clicked ${String(run.count)} times at ${run.detail.replace(/^.*?at /u, '')}`
    case 'press':
      return `pressed ${run.keys.join(', ')}`
    case 'scroll':
      return run.count === 1 ? 'scrolled' : `scrolled ${String(run.count)} times`
  }
}

/**
 * Render the report prepended to the agent's next Tool result.
 * @param actions - interactions recorded since the last report.
 * @returns the report lines, or an empty string when the user did nothing.
 */
export function formatHumanActions(actions: readonly HumanAction[]): string {
  if (actions.length === 0) return ''
  const runs = groupHumanActions(actions)
  const shown = runs.slice(-MAX_RUNS)
  const hidden = runs.length - shown.length
  const lines = shown.map(run => `- ${lineOf(run)}`)
  if (hidden > 0) lines.unshift(`- ${String(hidden)} earlier interaction(s)`)
  const last = actions.at(-1)
  return [
    'The user used the browser while you were away:',
    ...lines,
    ...last === undefined ? [] : [`They left the page at ${last.url}. Read it again before acting on what you saw earlier.`],
  ].join('\n')
}
