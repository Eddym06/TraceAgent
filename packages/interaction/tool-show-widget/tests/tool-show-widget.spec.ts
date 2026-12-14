import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import * as toolShowWidget from '@eddym06/traceagent-tool-show-widget'

async function setup(config: toolShowWidget.Config = {}) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  const fiber = await ctx.plugin(toolShowWidget, config)
  const call = (args: Record<string, unknown>) => ctx.tools.execute({
    signal: new AbortController().signal, callId: ToolCallId('widget-1'), name: 'show_widget', arguments: args,
  })
  return { ctx, fiber, call }
}

describe('show_widget tool', () => {
  it('records a drawing and returns at once', async () => {
    const { call } = await setup()
    await expect(call({ title: 'Options', code: '<svg></svg>' }))
      .resolves.toMatchObject({ isError: false, content: [{ type: 'text', text: '{"shown":true}' }] })
  })

  it('tells the model the frame has no network and how to hand text back', async () => {
    const { ctx } = await setup()
    const schema = ctx.tools.schemas().find(tool => tool.name === 'show_widget')
    expect(schema?.description).toContain('no network and no file access')
    expect(schema?.description).toContain('sendPrompt(text)')
  })

  it('rejects an empty title, empty code, a long title, and code over the byte limit', async () => {
    const { call } = await setup({ maxCodeBytes: 1_000 })
    for (const args of [
      { title: ' ', code: '<p/>' }, { title: 'x', code: ' ' },
      { title: 'x'.repeat(81), code: '<p/>' }, { title: 'x', code: 'é'.repeat(501) },
    ]) {
      await expect(call(args)).resolves.toMatchObject({ isError: true })
    }
  })

  it('removes the tool when its plugin is disposed', async () => {
    const { ctx, fiber } = await setup()
    await fiber.dispose()
    expect(ctx.tools.get('show_widget')).toBeUndefined()
  })
})
