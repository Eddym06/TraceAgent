/** Model-facing `turn_into_project`: gives a quick-start conversation a folder of its own once the agent's turn ends. */

import type { Context } from '@eddym06/cordis'
import type { Agent } from '@eddym06/traceagent-agent'
import type {} from '@eddym06/traceagent-api-session-controller'
import type {} from '@eddym06/traceagent-api-workspace-controller'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { Session } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-system-prompt'
import { defineTool } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-workspace'

const SERVICES = ['tools', 'systemPrompt', 'sessionController', 'workspaceController', 'workspaceRegistry']

/** Said only in the quick-start folder, where the agent would otherwise work as in any project. */
const QUICK_START = `# Quick start folder

This session works in the quick-start folder, which all quick conversations of the user share. A small thing (a note, one page, a script) stays here.

An app, a site, a server, or anything with several files that the user will keep becomes a project with a folder of its own. You decide when that is so and choose the name; the user does not have to ask. Use turn_into_project (load it with enable_tools if it is not available yet) as soon as you know, and always before you run a package manager, create an environment, or start a server. Put the work that remains in next: you continue it by yourself in the new folder.

Never install dependencies in this folder.`

function notice(text: string, summary: string) {
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'plugin', plugin: 'tool-peer-sessions', form: 'notice', summary },
  })
}

/**
 * Register the tool where the application has Workspaces and a Session Controller; elsewhere it does not exist.
 * @param ctx - context carrying the tool registry and the permission question of the caller.
 * @param movesFreely - whether an agent has full access with nobody to ask.
 */
export function registerProjectTool(ctx: Context, movesFreely: (caller: Agent) => boolean): void {
  ctx.inject(SERVICES, (inner) => {
    const scheduled = new WeakSet<Agent>()
    /** Sessions whose newest turn ran to its end, so nobody stopped the agent after it asked for the move. */
    const finished = new WeakSet<Session>()
    let active = true
    inner.on('session/event', (session, event) => {
      if (event.type !== 'turn/end') return
      if (event.data.reason.kind === 'completed') finished.add(session)
      else finished.delete(session)
    }, { global: true })
    inner.effect(() => () => { active = false }, 'tool-peer-sessions: project moves')

    const move = async (caller: Agent, name: string, next: string): Promise<void> => {
      await caller.whenIdle()
      scheduled.delete(caller)
      if (!active || !finished.has(caller.session)) return
      let sessionId
      try {
        sessionId = (await inner.sessionController.turnIntoProject({ sessionId: caller.id, name })).sessionId
      } catch (error) {
        caller.steer(notice(
          `The project "${name}" was not created, and this conversation stays where it is: ${String(error)}. Tell the user; do not try again unless they ask.`,
          `Project not created: ${name}`,
        ))
        return
      }
      // The browser follows the archived conversation to its project.
      await inner.workspaceRegistry.archiveSession(caller.id)
      if (next === '') return
      const found = await inner.sessionController.resolveAgent(sessionId)
      if ('error' in found) throw found.error
      found.agent.steer(notice(`The project is ready. Go on with what you left for this moment: ${next}`, 'Project ready'))
    }

    inner.on('tools/pre-execute', async (exec, next) => {
      const verdict = await next()
      if (verdict.kind !== 'allow' || exec.name !== 'turn_into_project' || exec.agent === undefined || movesFreely(exec.agent)) return verdict
      const { name } = exec.arguments as { readonly name: string }
      return { kind: 'ask', reasonCode: 'sessions.project', reason: `Turn this conversation into a project: ${name.trim()}` }
    })

    inner.systemPrompt.section({
      name: 'session:quick-start',
      order: inner.systemPrompt.getSectionOrder('QUICK_START'),
      text: ({ agent }) => {
        const header = agent?.session.header
        // A subagent works for the conversation that would move, and cannot move itself.
        return header?.cwd !== undefined && header.origin !== 'subagent' && header.cwd === inner.workspaceController.quickStartPath
          ? QUICK_START
          : ''
      },
    })

    inner.tools.register(defineTool({
      name: 'turn_into_project',
      description: 'Give this conversation a project folder of its own. Only for a session that works in the general quick-start folder, which all quick conversations share. '
        + 'When your turn ends, a folder with this name is created beside it, the files this conversation made move there, and the conversation continues there. '
        + 'Call it last, then end your turn with one sentence that tells the user the name of the project.',
      parameters: {
        name: { type: 'string', required: true, description: 'Folder and project name in the user\'s language, two to four words that say what it is, such as "Recipe planner".' },
        next: { type: 'string', description: 'Work to do in the new folder right after the move, such as installing dependencies and checking that the app starts. Omit it when nothing is left to do.' },
      },
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
        render: (_args, value) => [{ type: 'text', text: value.text }],
      },
      presentCall: args => ({ card: 'generic', kind: 'other', title: `Turn into a project: ${args.name}`, rawInput: args }),
      async execute(args, exec) {
        const caller = exec.agent
        if (caller === undefined) throw new Error('this tool requires a calling agent')
        const { quickStartPath } = inner.workspaceController
        if (quickStartPath === undefined || caller.session.header.cwd !== quickStartPath) {
          throw new Error('this session does not work in the quick-start folder: it already has a folder of its own')
        }
        if (scheduled.has(caller)) throw new Error('the move is already waiting for your turn to end')
        const { path } = await inner.sessionController.checkProject({ sessionId: caller.id, name: args.name })
        exec.signal.throwIfAborted()
        scheduled.add(caller)
        finished.delete(caller.session)
        void move(caller, args.name.trim(), args.next?.trim() ?? '').catch((error: unknown) => {
          inner.logger.warn(`tool-peer-sessions: the move of session "${caller.id}" did not finish: ${String(error)}`)
        })
        return { text: `When your turn ends, this conversation continues in ${path}. Make no more changes; end your turn now.` }
      },
    }))
  })
}
