import { Context } from '@eddym06/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import ToolRuntime from '@eddym06/traceagent-tools'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import UserQuestionService from '@eddym06/traceagent-user-questions'
import { apply } from '../src/index.ts'

let ctx: Context | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
})

describe('ui-user-questions node plugin', () => {
  it('mounts no model-facing tool', async () => {
    ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(UserQuestionService)

    await ctx.plugin({ apply }).await()

    // Host UI registration must leave each preset's model-facing tool list intact.
    expect(ctx.tools.get('ask_user_question')).toBeUndefined()
  })
})
