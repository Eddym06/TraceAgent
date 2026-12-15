/** Terminal results: repeated lines are folded, and a summary never claims a save that did not happen. */

import { describe, expect, it } from 'vitest'
import { Context, Service } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import type { ContentBlock, GenerateOptions, StreamChunk } from '@eddym06/traceagent-llm'
import { SessionId } from '@eddym06/traceagent-session'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { SpillLocator, SpillStore } from '@eddym06/traceagent-spill'
import type { SaveTextSpill, SpillRef } from '@eddym06/traceagent-spill'
import * as SpillPolicy from '@eddym06/traceagent-spill-policy'
import { collapseRepeatedLines } from '../src/collapse.ts'

class StubStore extends SpillStore {
  saves: SaveTextSpill[] = []
  fail = false

  async saveText(input: SaveTextSpill): Promise<SpillRef> {
    if (this.fail) throw new Error('disk full')
    this.saves.push(input)
    return { locator: SpillLocator('/spill/out.txt'), bytes: input.content.length, retrievalHint: 'Read it.' }
  }
}

class StubLlm extends Service {
  requests: GenerateOptions[] = []

  constructor(ctx: Context) {
    super(ctx, 'llm')
  }

  async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
    this.requests.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '- 1 test failed' } }
  }
}

async function run(config: SpillPolicy.Config, name: string, output: string, fail = false) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(StubStore as never, {} as never)
  await ctx.plugin(StubLlm as never, {} as never)
  const store = ctx.spillStore as StubStore
  store.fail = fail
  await ctx.plugin(SpillPolicy, config)
  ctx.tools.register(defineContentToolFixture({
    name, description: name, parameters: {},
    async execute(): Promise<ContentBlock[]> { return [{ type: 'text', text: output }] },
  }))
  const agent = { options: { provider: 'p', model: 'm' }, session: { header: { id: SessionId('s1') } } }
  const result = await ctx.tools.execute({
    callId: ToolCallId('c1'), name, arguments: { command: 'node --test' }, agent, signal: new AbortController().signal,
  } as unknown as ToolExecution)
  const text = result.content.map(block => block.type === 'text' ? block.text : '').join('')
  return { text, store, llm: ctx.get('llm') as unknown as StubLlm }
}

describe('collapseRepeatedLines', () => {
  it('folds a run into one line with its count and leaves short runs alone', () => {
    const output = ['start', ...Array<string>(4).fill('Save checkpoint'), 'x', 'x', 'end'].join('\n')

    expect(collapseRepeatedLines(output, 3)).toBe('start\nSave checkpoint (4x)\nx\nx\nend')
  })

  it('keeps carriage returns, merges blank runs, and never makes the text longer', () => {
    expect(collapseRepeatedLines('retrying now\r\nretrying now\r\nretrying now\r\n', 3)).toBe('retrying now (3x)\r\n')
    expect(collapseRepeatedLines('a\n\n\n\n\nb', 3)).toBe('a\n\nb')
    expect(collapseRepeatedLines('}\n}\n}', 3)).toBe('}\n}\n}')
  })
})

describe('terminal results', () => {
  const config = { maxInlineBytes: 50_000, summarizeAboveBytes: 1_000, collapseRepeatedLines: 3 }

  it('folds terminal output and leaves other tools untouched', async () => {
    const output = Array<string>(5).fill('Save checkpoint').join('\n')

    expect((await run(config, 'pwsh', output)).text).toBe('Save checkpoint (5x)')
    expect((await run(config, 'grep', output)).text).toBe(output)
  })

  it('folds counting lines through the tool and explains the marks in the prompt', async () => {
    const output = Array.from({ length: 12 }, (_, step) => `cleaning ${String(step + 1)}/12`).join('\n')
    const { text } = await run({ ...config, collapseCounterRuns: 5 }, 'pwsh', output)

    expect(text).toBe('cleaning (1..12)/12')
  })

  it('saves the full output before summarizing, and ends with the last lines', async () => {
    const output = `${Array.from({ length: 200 }, (_, line) => `line ${String(line)}`).join('\n')}\n[exit code: 1]`
    const { text, store, llm } = await run(config, 'pwsh', output)

    expect(store.saves.map(save => save.content)).toEqual([output])
    expect(text).toContain('- 1 test failed')
    expect(text).toContain('Full output stored at: /spill/out.txt')
    expect(text.endsWith('[exit code: 1]')).toBe(true)
    expect(JSON.stringify(llm.requests[0]?.messages)).toContain('node --test')
  })

  it('keeps every one of 60 failures verbatim, even though the summary lists none of them', async () => {
    const lines = Array.from({ length: 3000 }, (_, line) => line % 50 === 7
      ? `[ERROR] E${String(line)} no se puede resolver el modulo en src/a${String(line)}.ts:${String(line)}`
      : `[INFO] paso ${String(line)} correcto en ${String((line * 7) % 90)} ms`)
    const { text, store } = await run(config, 'pwsh', `${lines.join('\n')}\n[exit code: 1]`)

    const failures = lines.flatMap((line, index) => line.startsWith('[ERROR]') ? [`L${String(index + 1)}: ${line}`] : [])
    expect(failures).toHaveLength(60)
    for (const failure of failures) expect(text).toContain(failure)
    expect(text).toContain('(60 of 60;')
    expect(text.endsWith('[exit code: 1]')).toBe(true)
    expect(store.saves).toHaveLength(1)
  })

  it('says how many failure lines it left out when they do not all fit', async () => {
    const lines = Array.from({ length: 2000 }, (_, line) => `[ERROR] E${String(line)} en archivo${String(line)}.ts`)
    const { text } = await run({ ...config, failureLinesBytes: 500 }, 'pwsh', lines.join('\n'))

    expect(text).toMatch(/\.\.\. \d+ more failure lines are in the full output/)
    expect(text).toContain('L1: [ERROR] E0')
  })

  it('keeps the output inline when it cannot be saved', async () => {
    const output = Array.from({ length: 200 }, (_, line) => `line ${String(line)}`).join('\n')
    const { text, llm } = await run(config, 'pwsh', output, true)

    expect(text).toBe(output)
    expect(llm.requests).toHaveLength(0)
  })
})
