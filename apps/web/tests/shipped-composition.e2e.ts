// Boots the shipped Web composition over the built dist this lane already uses
// and asserts what that composition produces: the model-visible tool catalog
// and file-reference guidance plus its HTTP, retry, sandbox, and approval defaults.
// No browser and no model call — these are composition facts, and the browser
// scenarios in this lane cover the surface itself.
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { ToolCallId } from '@eddym06/traceagent-llm'
import { canonicalPath, writableRoots } from '@eddym06/traceagent-sandbox'
import { SessionId } from '@eddym06/traceagent-session'
// These imports carry the tools/sandboxPolicy/approval Context merges.
import { RUN_CODE_NAME } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-sandbox-policy'
import type {} from '@eddym06/traceagent-user-approval'
import type {} from '@eddym06/traceagent-permission-presets'
import type {} from '@eddym06/traceagent-agent-presets'
import type {} from '@eddym06/traceagent-commands'
import type {} from '@eddym06/traceagent-system-prompt'
import { launchWebScaffold, type WebScaffold } from './scaffold.ts'

const FILE_REFERENCE_PROMPT = fileURLToPath(new URL(
  './expected/web-runtime-context/file-reference-prompt.expected.md', import.meta.url,
))

/**
 * The catalog the shipped Web composition puts in front of the model, minus the
 * ripgrep-dependent pair below. The absences are deliberate, not incidental
 * gaps: the `cordis_*` toolset executes model-written JavaScript that no
 * sandbox row confines, and `mcp_*` servers spawn outside `ctx.shell`.
 * `web_fetch` is present because public-address enforcement and one-shot
 * approval now confine its model-selected request target. The composition
 * Agent Note owns the rationale and its sources.
 *
 * `ast_search` and `ast_replace` are ordinary roster members rather than
 * binary-dependent exclusions like `glob`/`grep`: the ast-grep executable ships
 * INSIDE `@eddym06/traceagent-tool-ast-grep`, so the pair resolves on every host
 * that installs the dependency.
 */
const EXPECTED_TOOLS = [
  'agent_delete',
  'agent_restrict',
  'agent_status',
  'api_lookup',
  'ask_user_question',
  'ast_replace',
  'ast_search',
  'bash',
  'bisect',
  'browser_click',
  'browser_close',
  'browser_console',
  'browser_dialog',
  'browser_drag',
  'browser_extract',
  'browser_fill_form',
  'browser_navigate',
  'browser_network',
  'browser_observe',
  'browser_perf',
  'browser_press',
  'browser_screenshot',
  'browser_scroll',
  'browser_select',
  'browser_tabs',
  'browser_type',
  'browser_upload',
  'browser_wait',
  'checkpoint_diff',
  'checkpoint_list',
  'checkpoint_restore',
  'ci_doctor',
  'codemod',
  'copy_file',
  'create_goal',
  'data_peek',
  'delete',
  'edit',
  'env_doctor',
  'exit_plan_mode',
  'file_info',
  'get_goal',
  'impact',
  'interrupt_agent',
  'job_kill',
  'job_list',
  'job_output',
  'list_agents',
  'lsp',
  'lsp_rename',
  'make_dir',
  'mcp_list',
  'mcp_release',
  'mcp_use',
  'memory_forget',
  'memory_list',
  'memory_remember',
  'migrate_check',
  'move_file',
  'multi_file_edit',
  'patch',
  'perf_profile',
  'ports',
  'present',
  'probe',
  'propose_next_actions',
  'ralph',
  'read',
  'read_document',
  'read_image',
  'replace_lines',
  'run_chain',
  'run_tests',
  'schedule_create',
  'schedule_delete',
  'schedule_list',
  'scout',
  'send_message',
  'show_widget',
  'skill',
  'snapshot_review',
  'subagent',
  'subagent_explore',
  'subagent_fork',
  'terminal_dynamics_read',
  'test_impact',
  'todo_write',
  'trace_prepare',
  'trace_report',
  'trace_resolve',
  'update_goal',
  'web_fetch',
  'web_search',
  'workflow',
  'write',
]

/**
 * `glob` and `grep` come from `ta-tool-fs-search`, which spawns the PACKAGED
 * ripgrep binary (`@vscode/ripgrep`) through the subprocess seam, so the pair
 * is always present on every host — asserted as fixed members, not a host
 * dependency.
 */
const RIPGREP_TOOLS = ['glob', 'grep']

let scaffold: WebScaffold | undefined

afterEach(async () => {
  await scaffold?.close()
  scaffold = undefined
})

it('assembles the shipped Web transport, catalog, guidance, and defaults', async () => {
  scaffold = await launchWebScaffold({ deepSeekMissingCredential: true })
  const ctx = scaffold.ctx
  const index = await fetch(`http://127.0.0.1:${String(ctx.webServer.port)}`, {
    headers: { 'accept-encoding': 'gzip' },
  })
  expect(index.headers.get('content-encoding')).toBe('gzip')
  expect(index.headers.get('vary')).toContain('Accept-Encoding')
  await index.body?.cancel()
  expect(ctx.llm.providerRetryPolicy('deepseek-official')).toMatchInlineSnapshot(`
    {
      "initialDelayMs": 500,
      "jitterRatio": 0.1,
      "maxDelayMs": 10000,
      "maxRetries": 5,
      "mode": "normal",
      "retryableCodes": [
        "EMPTY_RESPONSE",
        "RATE_LIMIT",
        "SERVER",
        "TIMEOUT",
        "TRANSPORT",
      ],
    }
  `)
  await ctx.settings.update('llm-deepseek', {
    retryPolicy: { mode: 'always', maxRetries: 5 },
  })
  expect(ctx.llm.providerRetryPolicy('deepseek-official')).toMatchInlineSnapshot(`
    {
      "initialDelayMs": 500,
      "jitterRatio": 0.1,
      "maxDelayMs": 10000,
      "mode": "always",
    }
  `)
  await ctx.settings.update('llm-pi-ai', {
    providers: {
      openai: {},
      anthropic: { retryPolicy: { mode: 'always' } },
    },
  })
  expect(ctx.llm.providerRetryPolicy('openai')).toMatchInlineSnapshot(`
    {
      "initialDelayMs": 500,
      "jitterRatio": 0.1,
      "maxDelayMs": 10000,
      "maxRetries": 5,
      "mode": "normal",
      "retryableCodes": [
        "EMPTY_RESPONSE",
        "RATE_LIMIT",
        "SERVER",
        "TIMEOUT",
        "TRANSPORT",
      ],
    }
  `)
  expect(ctx.llm.providerRetryPolicy('anthropic')).toMatchInlineSnapshot(`
    {
      "initialDelayMs": 500,
      "jitterRatio": 0.1,
      "maxDelayMs": 10000,
      "mode": "always",
    }
  `)
  // The catalog belongs to an AGENT, not to the process: every model-facing row
  // now lives in a preset mounted under one session's scope, so the global
  // layer holds only self-gating host rows and a caller must name the agent to see the rest. This
  // composes from the deployment default — what a session that names no preset
  // gets — which is the shape this test has always been about.
  // The only process-global rows are host tools that gate themselves per
  // session: the lazy MCP gate and the user-terminal reader.
  expect(ctx.tools.schemas().map(schema => schema.name).sort())
    .toEqual(['mcp_list', 'mcp_release', 'mcp_use', 'terminal_dynamics_read'])
  const handle = await ctx.agents.create({
    sessionId: SessionId('shipped-composition'),
    setup: agentCtx => ctx.agentPresets.mount(agentCtx).then(() => undefined),
  })
  try {
    const names = ctx.tools.schemas(handle.agent).map(schema => schema.name).sort()
    expect(names.filter(name => !RIPGREP_TOOLS.includes(name))).toEqual(EXPECTED_TOOLS)
    // The packaged ripgrep binary ships with the dependency, so the pair is a
    // fixed roster member on every host.
    expect(names.filter(name => RIPGREP_TOOLS.includes(name))).toEqual(RIPGREP_TOOLS)
    const fileReferenceSection = (await ctx.systemPrompt.assemble({ scope: handle.agent })).sections
      .find(section => section.name === 'ui:deliverable-file-references')
    expect(fileReferenceSection?.text).toBe(readFileSync(FILE_REFERENCE_PROMPT, 'utf8').trimEnd())
  } finally {
    await handle.dispose()
  }
  // `workspace-write` is not "the workspace and nothing else": the shared roots
  // helper always admits the temp directories too. Pinning it against an
  // explicit mode keeps the claim independent of this surface's default, and
  // keeps a future sandbox-confinement test from being run inside /tmp — where an
  // "escape" write succeeds by design and reads as a sandbox failure.
  expect(writableRoots(scaffold.ctx.sandboxPolicy.resolve({ mode: 'workspace-write' }))).toEqual(
    expect.arrayContaining([canonicalPath('/tmp'), canonicalPath(tmpdir())]),
  )
  expect(scaffold.ctx.sandboxPolicy.defaultMode).toBe('danger-full-access')
  expect(scaffold.ctx.approval.config.policy).toBe('never')
  expect(scaffold.ctx.permissionPresets.defaultPreset).toBe('danger-full-access')

  const commandHandle = await scaffold.ctx.agents.create({
    sessionId: SessionId('shipped-command-catalog'),
    meta: { cwd: scaffold.workspaceCwd },
    agentOptions: { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
  })
  try {
    expect(scaffold.ctx.commands.list(commandHandle.agent)).toContainEqual({
      definitionId: '@eddym06/traceagent-command-feedback',
      name: 'feedback',
      description: 'Record feedback about this session',
      input: { hint: '<text>' },
    })
  } finally {
    await commandHandle.dispose()
  }
}, 120_000)

it('opens a session recorded under the retired PTC preset in the Agent mode', async () => {
  // PTC is no longer shipped: the roster resolves its id to the mode that
  // replaced it (see the agent-presets shipped-root spec), so a session that
  // still names it composes exactly the default Agent catalog.
  scaffold = await launchWebScaffold({ deepSeekMissingCredential: true })
  const ctx = scaffold.ctx
  expect((await ctx.agentPresets.resolve('ptc')).id).toBe('agent')
  const retired = await ctx.agents.create({
    sessionId: SessionId('shipped-ptc-composition'),
    setup: agentCtx => ctx.agentPresets.mount(agentCtx, 'ptc').then(() => undefined),
  })
  const current = await ctx.agents.create({
    sessionId: SessionId('shipped-agent-composition'),
    setup: agentCtx => ctx.agentPresets.mount(agentCtx, 'agent').then(() => undefined),
  })
  try {
    const names = async (scope: typeof retired.agent): Promise<string[]> =>
      (await ctx.systemPrompt.assemble({ scope })).tools.map(tool => tool.name).sort()
    const retiredTools = await names(retired.agent)
    expect(retiredTools).not.toContain(RUN_CODE_NAME)
    expect(retiredTools).toEqual(await names(current.agent))
  } finally {
    await retired.dispose()
    await current.dispose()
  }
}, 120_000)

it('lets a preset producer reach the background-job registry', async () => {
  scaffold = await launchWebScaffold()
  const ctx = scaffold.ctx
  const handle = await ctx.agents.create({
    sessionId: SessionId('shipped-background-job'),
    meta: { cwd: scaffold.workspaceCwd },
    setup: agentCtx => ctx.agentPresets.mount(agentCtx).then(() => undefined),
  })
  try {
    const signal = new AbortController().signal
    // `tool-bash` is a preset row and `tasks` is a host registry; the producer
    // resolves it with `ctx.get`, so a registry hidden behind a preset realm
    // fails here — with every task control still listed in the catalog above.
    const started = await ctx.tools.execute({
      signal,
      callId: ToolCallId('shipped-bash-background'),
      name: 'bash',
      arguments: {
        command: 'printf SHIPPED_BACKGROUND_OK',
        description: 'shipped background probe',
        run_in_background: true,
      },
      agent: handle.agent,
    })
    expect({ isError: started.isError, content: started.content }).toEqual({
      isError: false,
      content: [{
        type: 'text',
        text: 'started background job bash-1; it is stopped after 10 min if it has not ended (set your own timeoutMs for longer work, or service: true for a server).',
      }],
    })

    // The controller reads what the producer started: same registry, one
    // owner. A per-preset registry would list nothing here even on success.
    const listed = await ctx.tools.execute({
      signal,
      callId: ToolCallId('shipped-task-list'),
      name: 'job_list',
      arguments: {},
      agent: handle.agent,
    })
    expect(listed.isError).toBe(false)
    expect(listed.content).toEqual([
      { type: 'text', text: expect.stringContaining('bash-1 [bash]') as unknown as string },
    ])

    // The full round trip: the output a host-plane producer wrote is collected
    // through a preset-plane control, which is the linkage the realm severed.
    const collected = await ctx.tools.execute({
      signal,
      callId: ToolCallId('shipped-task-output'),
      name: 'job_output',
      arguments: { job_id: 'bash-1', wait: true },
      agent: handle.agent,
    })
    expect(collected.isError).toBe(false)
    expect(collected.content).toEqual([
      { type: 'text', text: expect.stringContaining('SHIPPED_BACKGROUND_OK') as unknown as string },
    ])
  } finally {
    await handle.dispose()
  }
}, 120_000)
