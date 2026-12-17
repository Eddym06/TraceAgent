import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { createScope, scopeOf } from '@eddym06/traceagent-scope'
import type { Scope, ScopeKey } from '@eddym06/traceagent-scope'
import SystemPrompt, { renderPrompt } from '@eddym06/traceagent-system-prompt'
import * as Persona from '../src/persona.ts'

const MODES: readonly Persona.PersonaMode[] = ['agent', 'plan', 'manual', 'creator']

/**
 * Mint a scope whose holders can reach the prompt registry and the tool registry.
 * @param ctx - the owning context.
 * @returns the minted scope.
 */
async function mintScope(ctx: Context): Promise<Scope> {
  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, { name: 'persona' }) },
    { inject: ['systemPrompt', 'tools'] }))
  return scope
}

/**
 * The key a test scope was minted with.
 * @param scope - a scope minted by {@link mintScope}.
 * @returns its scope key.
 */
function scopeKey(scope: Scope): ScopeKey {
  return scopeOf(scope.ctx)!
}

/** A presence predicate that answers the same value for every name. */
const everyTool = (present: boolean) => () => present

/**
 * A presence predicate that reports exactly the named tools as visible.
 * @param names - visible tool names.
 * @returns the predicate.
 */
function only(...names: string[]): Persona.ToolPresence {
  const visible = new Set(names)
  return name => visible.has(name)
}

describe('the shipped personas', () => {
  it('states one authority ladder in every mode', () => {
    for (const mode of MODES) {
      const text = Persona.personaText(mode, everyTool(true))
      expect(text).toContain('In order of authority:')
      expect(text).toContain('1. This system prompt and the runtime context')
      expect(text).toContain('never the rules in 1.')
      expect(text).not.toContain('overrides these defaults')
      expect(text).toContain('{{model}}')
    }
  })

  it('describes Manual mode as collaborative step-by-step execution', () => {
    const text = Persona.personaText('manual', everyTool(true))
    expect(text).toContain('step by step')
    expect(text).toContain('explicit user confirmation')
  })

  it('names a tool only when the scope can call it', () => {
    const withTools = Persona.personaText('agent', everyTool(true))
    expect(withTools).toContain('lsp for precise definitions')
    expect(withTools).toContain('Run impact before changing a symbol')
    expect(withTools).toContain('browser_*')
    expect(withTools).toContain('present for existing files')
    expect(withTools).toContain('subagent_explore')
    expect(withTools).toContain('workflow')
    expect(withTools).toContain('schedule_create')
    expect(withTools).toContain('move_file to rename or move')
    expect(withTools).toContain('run_tests runs the project test suite')
    expect(withTools).toContain('end the turn with propose_next_actions offering one to three concrete next steps')
    expect(withTools).toContain('a shell cat or Get-Content does not count, so read the file with read first')
    expect(withTools).toContain('call show_widget when a picture explains better than text')
    for (const mode of MODES) expect(Persona.personaText(mode, everyTool(true))).toContain('- Draw:')

    const withoutTools = Persona.personaText('agent', everyTool(false))
    expect(withoutTools).not.toContain('lsp')
    expect(withoutTools).not.toContain('impact')
    expect(withoutTools).not.toContain('browser_')
    expect(withoutTools).not.toContain('- Deliver: present')
    expect(withoutTools).not.toContain('propose_next_actions')
    expect(withoutTools).not.toContain('subagent_explore')
    expect(withoutTools).not.toContain('subagent_fork')
    expect(withoutTools).not.toContain('Use workflow when')
    expect(withoutTools).not.toContain('schedule_create')
    expect(withoutTools).not.toContain('move_file')
    expect(withoutTools).not.toContain('run_tests')
    expect(withoutTools).not.toContain('show_widget')
    // Guidance that needs no tool survives.
    expect(withoutTools).toContain('grep for text')
    expect(withoutTools).toContain('Run commands: bash')
  })

  it('keeps the shared body to one home per mode', () => {
    for (const mode of MODES) {
      const text = Persona.personaText(mode, everyTool(true))
      expect(text.match(/In order of authority:/g)).toHaveLength(1)
      expect(text.match(/Formatting: you may use Mermaid/g)).toHaveLength(1)
    }
  })

  it('omits a look-up line when the mode has no look-up tool', () => {
    const plan = Persona.personaText('plan', only('lsp'))
    expect(plan).toContain('Search and read: grep, glob, read (offset and limit for large files), ast_search, lsp.')
    expect(plan).not.toContain('Look things up:')
    expect(plan).not.toContain('Outside the repository')
  })

  it('states each path and test guideline once and offers file_info to the read-only modes', () => {
    const agent = Persona.personaText('agent', everyTool(true))
    expect(agent.match(/- Move and inspect paths:/g)).toHaveLength(1)
    expect(agent.match(/- Check your work:/g)).toHaveLength(1)

    for (const mode of ['plan', 'manual'] as const) {
      const text = Persona.personaText(mode, only('file_info'))
      expect(text).toContain('file_info to check whether a path exists and what it is')
      expect(text).not.toContain('move_file')
      expect(Persona.personaText(mode, everyTool(false))).not.toContain('file_info')
    }
  })

  it('names the skill loader in a read-only mode when it is visible', () => {
    expect(Persona.personaText('plan', only('skill'))).toContain('skill to load a named procedure')
    expect(Persona.personaText('plan', only('skill'))).not.toContain('subagent_explore')
  })

  it('names browser diagnostics only when the browser records them', () => {
    const withDiagnostics = Persona.personaText('agent', only('browser_navigate', 'browser_console', 'browser_network', 'browser_perf'))
    expect(withDiagnostics).toContain('an explanation of what failed or feels slow')
    expect(withDiagnostics).toContain('browser_console, browser_network and browser_perf need no approval')

    const navigationOnly = Persona.personaText('agent', only('browser_navigate'))
    expect(navigationOnly).toContain('browser_* when a page needs interaction or a visual check')
    expect(navigationOnly).not.toContain('browser_console')
  })

  it('names browser_fill_form only when the browser offers it', () => {
    expect(Persona.personaText('agent', only('browser_navigate', 'browser_fill_form'))).toContain('browser_fill_form to set every field of a form')
    expect(Persona.personaText('agent', only('browser_navigate'))).not.toContain('browser_fill_form')
  })

  it('offers delegation without fan-out guidance when only a subagent runs', () => {
    const text = Persona.personaText('agent', only('subagent_explore'))
    expect(text).toContain('- Delegate: subagent_explore')
    expect(text).not.toContain('Use workflow when')
  })

  it('contributes no suffix when the config omits one', () => {
    const sections: Array<{ text: unknown }> = []
    const fake = {
      effect: (run: () => unknown) => run(),
      systemPrompt: {
        section: (section: { text: unknown }) => { sections.push(section) },
        getSectionOrder: () => 0,
      },
    }
    Persona.apply(fake as never, { mode: 'agent' })
    expect(sections).toHaveLength(2)
    expect(typeof sections[0]?.text).toBe('function')
    expect(sections[1]?.text).toBe('')
  })

  it('drops the citation clause when neither web tool is visible', () => {
    const manual = Persona.personaText('manual', only('read_document'))
    expect(manual).toContain('read_document for PDF, Office and HTML')
    expect(manual).not.toContain('Cite the URL')
  })

  it('points the Creator mode at the current harness home', () => {
    const text = Persona.personaText('creator', everyTool(true))
    expect(text).toContain('${TA_HOME:-${DSH_HOME:-$HOME/.ta}}/.agent-presets/<id>/')
    expect(text).not.toContain('.dsh')
  })

  it('registers a scoped prefix and suffix, and resolves tool visibility per assembly', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt, { personaPrefix: 'Deployment persona.' })
    ctx.systemPrompt.variable('model', () => 'test-model')
    ctx.provide('tools', { get: () => undefined } as never)
    const scope = await mintScope(ctx)

    const fiber = await scope.ctx.plugin(Persona, { mode: 'manual', suffix: 'Trailing sentence.' })
    const prompt = renderPrompt(await ctx.systemPrompt.assemble({ scope: scopeKey(scope) }))
    expect(prompt).toContain('You are TraceAgent in Manual mode, powered by the test-model model.')
    expect(prompt).toContain('Trailing sentence.')
    expect(prompt).not.toContain('Deployment persona.')
    expect(prompt).not.toContain('lsp for')

    await fiber.dispose()
    const after = renderPrompt(await ctx.systemPrompt.assemble({ scope: scopeKey(scope) }))
    expect(after).toContain('Deployment persona.')
    expect(after).not.toContain('You are TraceAgent in Manual mode')
  })

  it('reports tool visibility through the assembling scope', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt, { personaPrefix: '' })
    ctx.systemPrompt.variable('model', () => 'test-model')
    const seen: unknown[] = []
    let visible = false
    ctx.provide('tools', {
      get: (name: string, scope: unknown) => {
        seen.push([name, scope])
        return visible && name === 'lsp' ? {} : undefined
      },
    } as never)
    const scope = await mintScope(ctx)
    await scope.ctx.plugin(Persona, { mode: 'agent' })
    expect(renderPrompt(await ctx.systemPrompt.assemble({ scope: scopeKey(scope) }))).not.toContain('lsp for precise definitions')
    visible = true
    expect(renderPrompt(await ctx.systemPrompt.assemble({ scope: scopeKey(scope) }))).toContain('lsp for precise definitions')
    expect(seen.length).toBeGreaterThan(0)
  })
})
