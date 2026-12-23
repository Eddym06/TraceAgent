/**
 * Model-facing `preview_change`: hands visual edits to `ctx.changeProposals`, which shows the user their app Before
 * and After, instead of making them. The user applies or turns down the proposal; the tool never writes the project.
 * @module @eddym06/traceagent-tool-change-proposal
 */

import type { Context } from '@eddym06/cordis'
import type { Agent } from '@eddym06/traceagent-agent'
import { ProposalBuildError } from '@eddym06/traceagent-change-proposals'
import type { ProposalEdit, ProposalOutcome, ProposalView } from '@eddym06/traceagent-change-proposals'
import type {} from '@eddym06/traceagent-system-prompt'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-user-approval'

export const name = 'tool-change-proposal'
export const inject = ['tools', 'systemPrompt', 'changeProposals']

const SECTION = `## Showing a visual change before making it\n${[
  'preview_change shows the user their own app Before and After an edit, and leaves the project as it is until they press Apply.',
  '- Use it when the user asks for a change they will see on a page of this project (colors, layout, texts, a component, a new section) and you can start the app. Read the files first, then give all the edits of the change in one call instead of editing the files.',
  '- The first time this comes up in a conversation, and unless the user already said what they prefer, ask with ask_user_question in their language: "I can show it to you first. It uses some more tokens of your key." with the options "See the proposal" and "Do it directly". Keep to that answer for the rest of the conversation.',
  '- Do not use it for changes with nothing to see, such as logic, tests, or documentation, nor when the app cannot be started: edit the files as usual.',
  '- When the user asks to adjust a proposal, call it again with based_on and only the new edits, written against the proposed text.',
  '- While a proposal is open, do not make its edits with other tools. A message tells you what the user decided.',
].join('\n')}`

/** One edit as the model writes it. */
interface EditArgs {
  readonly file_path: string
  readonly old_string?: string
  readonly new_string?: string
  readonly replace_all?: boolean
  readonly content?: string
  readonly delete?: boolean
}

function toEdit(edit: EditArgs): ProposalEdit {
  return {
    path: edit.file_path,
    ...edit.old_string === undefined ? {} : { oldText: edit.old_string },
    ...edit.new_string === undefined ? {} : { newText: edit.new_string },
    ...edit.replace_all === undefined ? {} : { replaceAll: edit.replace_all },
    ...edit.content === undefined ? {} : { content: edit.content },
    ...edit.delete === undefined ? {} : { delete: edit.delete },
  }
}

function difference({ name: screen, changed }: ProposalView): string {
  if (changed === 0) return `${screen}: nothing changes`
  const percent = changed * 100
  return `${screen}: ${percent < 0.1 ? 'under 0.1' : percent.toFixed(1)}% of the page changes`
}

/**
 * Write what the model reads about a finished comparison.
 * @param outcome - the proposal and what its page looks like as text.
 * @returns the result text.
 */
export function describeOutcome(outcome: ProposalOutcome): string {
  const { proposal, page } = outcome
  const unseen = proposal.views.every(view => view.changed === 0)
  return [
    `Proposal ${proposal.id} is open: the user can compare ${proposal.page} Before and After. The project is unchanged.`,
    `${proposal.views.map(difference).join('; ')}.`,
    ...unseen
      ? ['Before and After look the same on this page. Tell the user so. If the change shows elsewhere, call preview_change again with that page.']
      : [],
    `The changed page is titled "${page.title}" and starts with: ${page.text === '' ? '(no visible text)' : page.text}`,
    ...page.newErrors.length === 0 ? [] : [`Errors that appear only with your edits:\n${page.newErrors.map(error => `- ${error}`).join('\n')}`],
    'If this is not the page you meant, for example a login page, call preview_change again with the right one. '
    + 'Otherwise end your turn with one short sentence that invites the user to compare; a message tells you what they decide.',
  ].join('\n')
}

/** Ask before the copies hold the project's private settings, which make the app use its real services. */
async function confirmRealData(ctx: Context, agent: Agent, exec: ToolExecution): Promise<void> {
  const approval = ctx.get('approval')
  const outcome = approval === undefined
    ? 'unavailable'
    : await approval.request({
      agent,
      toolName: exec.name,
      callId: exec.callId,
      reason: 'Proposal preview: start the app with the private settings of .env, so it uses real data',
      reasonCode: 'proposal.realData',
      risk: 'high',
      signal: exec.signal,
    })
  if (outcome === 'allowed-once') return
  throw new Error('the user did not allow the preview to use the .env files; propose the change without env_files, or edit the files directly if they ask for that')
}

export function apply(ctx: Context): void {
  ctx.systemPrompt.section({
    name: 'tool:preview_change',
    order: ctx.systemPrompt.getSectionOrder('TOOL_BASH'),
    text: SECTION,
  })

  ctx.tools.register(defineTool({
    name: 'preview_change',
    description: 'Show the user a visual change in their own app before it is made. The edits go into a copy of the project; the current and the changed version '
      + 'are started side by side, one page of both is captured on a desktop and a phone screen, and the user compares them and presses Apply or Discard. '
      + 'It returns when the comparison is ready, which can take a minute or two.',
    parameters: {
      title: { type: 'string', required: true, description: 'Name of the change in two to five words, in the user\'s language.' },
      summary: { type: 'string', required: true, description: 'One sentence in the user\'s language that says what changes on screen, for somebody who does not read code.' },
      edits: {
        type: 'array',
        required: true,
        description: 'Every edit of the change, in order.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            file_path: { type: 'string', required: true, description: 'File in the project.' },
            old_string: { type: 'string', description: 'Exact text to replace; it must appear once unless replace_all is set.' },
            new_string: { type: 'string', description: 'Text that takes its place.' },
            replace_all: { type: 'boolean', description: 'Replace every occurrence.' },
            content: { type: 'string', description: 'Whole content, to create or rewrite the file. Use it without old_string.' },
            delete: { type: 'boolean', description: 'Delete the file.' },
          },
        },
      },
      command: {
        type: 'string',
        description: 'Command that starts the app from its folder, with {port} where the port goes, such as `npm run dev -- --port {port}`. The PORT variable holds it too. '
          + 'Leave it out for a page made only of files. The copy has node_modules but no Python environment: call the project\'s own interpreter by its full path.',
      },
      directory: { type: 'string', description: 'Folder of the app inside the project; the project itself by default.' },
      page: { type: 'string', description: 'Path of the page that shows the change, such as /pricing. Default: /' },
      based_on: { type: 'string', description: 'Open proposal to adjust, such as p1. The new edits are written against its text.' },
      env_files: {
        type: 'boolean',
        description: 'Copy the .env files too, after asking the user, because the app then uses its real services. Only when the page does not work without them.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          proposal: { type: 'string', required: true },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
      // The row in the conversation finds the proposal it shows by this id.
      presentationMeta: (_args, value) => ({ proposal: value.proposal }),
    },
    async execute(args, exec) {
      if (exec.agent === undefined) throw new Error('preview_change needs an agent session')
      if (args.env_files === true) await confirmRealData(ctx, exec.agent, exec)
      const request = {
        agent: exec.agent,
        title: args.title,
        summary: args.summary,
        edits: args.edits.map(toEdit),
        ...args.based_on === undefined ? {} : { basedOn: args.based_on },
        app: {
          ...args.command === undefined || args.command.trim() === '' ? {} : { command: args.command },
          directory: args.directory ?? '.',
          page: args.page ?? '/',
        },
        realData: args.env_files === true,
        signal: exec.signal,
      }
      try {
        const outcome = await ctx.changeProposals.propose(request)
        return { proposal: outcome.proposal.id, text: describeOutcome(outcome) }
      } catch (error) {
        if (!(error instanceof ProposalBuildError)) throw error
        // The proposal exists and the user can read what went wrong, so the row keeps pointing at it.
        return { proposal: error.proposal.id, text: `Proposal ${error.proposal.id} could not be shown. The project is unchanged. ${error.message}` }
      }
    },
  }))
}
