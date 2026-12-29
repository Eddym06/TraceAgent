/**
 * Generate `docs/tool-catalog.md` from schemas collected by booting each tool
 * plugin. Runtime registration is the source of truth for computed schemas;
 * the manifest is checked against every on-disk `tool-*` package. `--check`
 * verifies the committed artifact. The original decision is recorded in
 * `.agents/notes/archived/process/2026-07-02-tool-schema-catalog.md`.
 */

import { globSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { Context } from '@eddym06/cordis'
import LlmRuntime from '@eddym06/traceagent-llm'
import type { ToolSchema } from '@eddym06/traceagent-llm'
import AgentRegistry from '@eddym06/traceagent-agent'
import type { Agent } from '@eddym06/traceagent-agent'
import { createScope } from '@eddym06/traceagent-scope'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import SqliteSessionQueryEngine from '@eddym06/traceagent-session-query-sqlite'
import GoalService from '@eddym06/traceagent-goal'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { type Config as ToolsConfig } from '@eddym06/traceagent-tools'
import LocalBashExecutor from '@eddym06/traceagent-bash-local'
import * as BashEnvPlugin from '@eddym06/traceagent-shell-env'
import { PwshLocalExecutor } from '@eddym06/traceagent-pwsh-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import EditValidation from '@eddym06/traceagent-edit-validation'
import { AttachmentStore } from '@eddym06/traceagent-attachment'
import type { ImageAttachmentLimits, ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@eddym06/traceagent-attachment'
import UserQuestionService from '@eddym06/traceagent-user-questions'
import WebRuntime from '@eddym06/traceagent-web'
import * as WebSearchExa from '@eddym06/traceagent-web-search-exa'
import * as WebFetchLocal from '@eddym06/traceagent-web-fetch-http'
import SubagentRuntime from '@eddym06/traceagent-subagent'
import type { SubagentProvider } from '@eddym06/traceagent-subagent'
import * as ToolSubagentControl from '@eddym06/traceagent-tool-subagent-control'
import * as ToolSubagentListAgents from '@eddym06/traceagent-tool-subagent-control/list-agents'
import * as ToolSubagentAccess from '@eddym06/traceagent-tool-subagent-control/access'
import SkillRegistry from '@eddym06/traceagent-skill'
import * as SkillFileSystem from '@eddym06/traceagent-skill-filesystem'
import LocalJobRegistry from '@eddym06/traceagent-jobs-local'
import * as ToolAskUser from '@eddym06/traceagent-tool-ask-user'
import * as ToolNextActions from '@eddym06/traceagent-tool-next-actions'
import * as ToolShowWidget from '@eddym06/traceagent-tool-show-widget'
import * as ToolBash from '@eddym06/traceagent-tool-bash'
import * as ToolPwsh from '@eddym06/traceagent-tool-pwsh'
import * as ToolBashPersistent from '@eddym06/traceagent-tool-bash-persistent'
import * as ToolPwshPersistent from '@eddym06/traceagent-tool-pwsh-persistent'
import * as ToolRunChain from '@eddym06/traceagent-tool-run-chain'
import CordisHostRunner from '@eddym06/traceagent-cordis-host-runner'
import * as ToolCordis from '@eddym06/traceagent-tool-cordis'
import * as ToolPresent from '@eddym06/traceagent-tool-present'
import * as ToolFs from '@eddym06/traceagent-tool-fs'
import * as ToolFsSearch from '@eddym06/traceagent-tool-fs-search'
import * as ToolStrReplaceEditor from '@eddym06/traceagent-tool-str-replace-editor'
import TerminalSessionService from '@eddym06/traceagent-terminal'
import * as ToolPty from '@eddym06/traceagent-tool-terminal'
import * as ToolGoal from '@eddym06/traceagent-tool-goal'
import * as ToolSchedule from '@eddym06/traceagent-schedule'
import * as ToolAgentMemory from '@eddym06/traceagent-agent-memory'
import Lsp from '@eddym06/traceagent-lsp'
import * as ToolLsp from '@eddym06/traceagent-tool-lsp'
import * as ToolSkill from '@eddym06/traceagent-tool-skill'
import * as ToolPeerSessions from '@eddym06/traceagent-tool-peer-sessions'
import * as ToolSessionQuery from '@eddym06/traceagent-tool-session-query'
import * as ToolTasks from '@eddym06/traceagent-tool-jobs'
import type TeamService from '@eddym06/traceagent-experimental-agent-team'
import * as ToolTeam from '@eddym06/traceagent-experimental-tool-agent-team'
import * as ToolTodo from '@eddym06/traceagent-tool-todo'
import * as ToolSubagent from '@eddym06/traceagent-tool-subagent'
import { registerListSubagentModels } from '../packages/subagent/tool-subagent/src/list-models.ts'
import * as ToolWeb from '@eddym06/traceagent-tool-web'
import * as ToolExtras from '@eddym06/traceagent-tool-extras'
import * as ToolBrowser from '@eddym06/traceagent-tool-browser'
import * as BrowserService from '@eddym06/traceagent-tool-browser/service'
import * as ToolAstGrep from '@eddym06/traceagent-tool-ast-grep'
import * as ToolMultiFileEdit from '@eddym06/traceagent-tool-multi-file-edit'
import VmWorkflowEngine from '@eddym06/traceagent-workflow-worker-thread'
import * as ToolRalph from '@eddym06/traceagent-tool-ralph'
import * as ToolWorkflow from '@eddym06/traceagent-tool-workflow'
import * as ToolEnvDoctor from '@eddym06/traceagent-tool-env-doctor'
import * as ToolChangeProposal from '@eddym06/traceagent-tool-change-proposal'
import * as ToolEnvyLock from '@eddym06/traceagent-tool-envylock'
import EnvyLockService from '@eddym06/traceagent-envylock'
import * as ToolSnapshotReview from '@eddym06/traceagent-tool-snapshot-review'
import * as ToolTestImpact from '@eddym06/traceagent-tool-test-impact'
import * as ToolMigrateCheck from '@eddym06/traceagent-tool-migrate-check'
import * as ToolCodemod from '@eddym06/traceagent-tool-codemod'
import * as ToolPerfProfile from '@eddym06/traceagent-tool-perf-profile'
import * as ToolProbe from '@eddym06/traceagent-tool-probe'
import * as ToolCiDoctor from '@eddym06/traceagent-tool-ci-doctor'
import * as ToolBisect from '@eddym06/traceagent-tool-bisect'
import * as ToolDataPeek from '@eddym06/traceagent-tool-data-peek'
import AudioRuntime from '@eddym06/traceagent-audio'
import * as AudioLocal from '@eddym06/traceagent-audio-local'
import * as ToolAudio from '@eddym06/traceagent-tool-audio'
import * as ToolTraceResolve from '@eddym06/traceagent-tool-trace-resolve'
import * as ToolApiLookup from '@eddym06/traceagent-tool-api-lookup'
import * as ToolScout from '@eddym06/traceagent-tool-scout'
import { githubSlug } from './verify-md-links.ts'

/** Attachment seam marker that makes the attachments-conditional `read_image` schema harvestable. */
class CatalogAttachmentStore extends AttachmentStore {
  readonly imageLimits: ImageAttachmentLimits = Object.freeze({
    maxImageBytes: 1,
    maxImagesPerMessage: 1,
    maxMessageImageBytes: 1,
    maxImagePixels: 1,
    maxImageDimension: 1,
    mediaTypes: Object.freeze(['image/png'] as const),
  })

  override validateImage(_input: SaveImageAttachment): Promise<void> {
    return Promise.reject(new Error('gen-tool-catalog: attachment validation is unreachable during schema harvest'))
  }

  override saveImage(_input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    return Promise.reject(new Error('gen-tool-catalog: attachment writes are unreachable during schema harvest'))
  }

  override readImage(_ref: ImageAttachmentRef): Promise<StoredImageAttachment> {
    return Promise.reject(new Error('gen-tool-catalog: attachment reads are unreachable during schema harvest'))
  }
}

const root = resolve(import.meta.dirname, '..')
const OUT = 'docs/tool-catalog.md'

/**
 * Register the descriptor needed to mount schema-producing consumers. Declares
 * the full capability set of the shipped in-process providers so consumers
 * mount under their shipped defaults (tool-subagent's default numeric maxDepth
 * requires `depthLimit`).
 */
function registerCatalogSubagentProvider(ctx: Context, name: string): void {
  const provider: SubagentProvider = {
    name,
    capabilities: { agentOptions: true, outputSchema: true, depthLimit: true, toolFilter: true, persona: true },
    inheritsParentContext: false,
    start: () => Promise.reject(new Error('tool-catalog provider cannot start a child')),
    // Declared so consumers configured for continuable background mode mount.
    prepareContinuable: () => Promise.reject(new Error('tool-catalog provider cannot prepare a child')),
  }
  ctx.subagents.registerProvider(provider)
}

/** Minted child-scope keys for packages whose tools are never global. */
const catalogChildScopes = new WeakMap<Context, Agent>()

/**
 * Install one scope-local tool package into an agent-like child scope for
 * schema harvest, without starting a model, Agent loop, or persistence backend.
 * @param ctx - catalog context owning the scope.
 * @param mountScoped - package installer for the scoped context.
 * @param key - agent-like scope key exposed to the package's scope selector.
 * @param inject - services the package installer must await before mounting.
 */
async function mountCatalogChildScope(
  ctx: Context,
  mountScoped: (childCtx: Context) => void,
  key: Agent = { id: SessionId('tool-catalog-child') } as Agent,
  inject: string[] = ['tools', 'systemPrompt', 'subagents'],
): Promise<void> {
  await ctx.plugin(Object.assign((inner: Context) => {
    mountScoped(createScope(inner, key).ctx)
  }, { inject }))
  catalogChildScopes.set(ctx, key)
}

/**
 * Tool package plus its hand-maintained boot recipe. The caller mounts the
 * prompt and registry; each recipe supplies only package-specific seams and
 * config, while `dir` participates in the completeness check.
 */
export interface ToolPackage {
  /** The npm package name, used as the catalog section heading. */
  pkg: string
  /** The `packages/<group>/<dir>` leaf name — matched by the completeness guard. */
  dir: string
  /**
   * Repo-relative implementation source linked per harvested tool. Packages
   * whose tools share one plugin may use a string; split plugins map each tool
   * name to its own source.
   */
  source: string | Readonly<Record<string, string>>
  /** Services or owning runtimes the package requires at execution time. */
  requires: string[]
  /** Session events or other visible state the tools write or affect. */
  writes: string[]
  /** Additional model-visible names shipped by example/app config. */
  shippedNames?: string[]
  /** Plug the injected seams + the tool plugin onto a context that already
   * carries `systemPrompt` + `tools`. */
  mount: (ctx: Context) => Promise<void>
  /** Agent-like scope key whose tool view is catalogued instead of the global view. */
  scope?: (ctx: Context) => Agent
  /**
   * Config for the caller's `ToolRuntime` mount. The registry itself ships a
   * model-facing tool (`run_code`, registered under a non-native `mode`), so
   * ITS catalog entry boots the registry in the mode that exposes it;
   * every other entry uses the default (native) registry.
   */
  toolsConfig?: ToolsConfig
  /**
   * A deployment note rendered after the package's tools, for a fact that
   * booting the package alone cannot show. The registered tool NAME can be a
   * load-time config (`tool-subagent`'s `toolName`), so one package may appear
   * under several names across deployments — the boot yields the package
   * DEFAULT, and this note records the shipped alternatives the model sees.
   */
  note?: string
}

/**
 * The boot manifest: every shipped tool package (a `tool-*` leaf under
 * `packages/`). Ordered by package name (the render order); the completeness
 * guard proves it is exhaustive against the on-disk glob.
 */
const TOOL_PACKAGES: ToolPackage[] = [
  {
    pkg: '@eddym06/traceagent-tool-ask-user',
    dir: 'tool-ask-user',
    source: 'packages/interaction/tool-ask-user/src/index.ts',
    requires: ['ctx.tools', 'ctx.userQuestions'],
    writes: ['tool/call', 'tool/result after a UI/provider answers the question'],
    async mount(ctx) {
      await ctx.plugin(UserQuestionService)
      await ctx.plugin(ToolAskUser)
    },
    note:
      'ask_user_question pauses the tool call until the active UI provider returns a human answer.',
  },
  {
    pkg: '@eddym06/traceagent-tool-next-actions',
    dir: 'tool-next-actions',
    source: 'packages/interaction/tool-next-actions/src/index.ts',
    requires: ['ctx.tools'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(ToolNextActions)
    },
    note:
      'propose_next_actions records one optional next step and returns at once; a chosen action reaches the model later as an ordinary user message carrying that action\'s prompt, and a declined offer sends nothing.',
  },
  {
    pkg: '@eddym06/traceagent-tool-show-widget',
    dir: 'tool-show-widget',
    source: 'packages/interaction/tool-show-widget/src/index.ts',
    requires: ['ctx.tools'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(ToolShowWidget)
    },
    note:
      'show_widget records one drawing and returns at once; the Web client runs it in an isolated frame and the Host runs none of it.',
  },
  {
    pkg: '@eddym06/traceagent-tools',
    dir: 'tools',
    source: 'packages/core/tools/src/ptc.ts',
    requires: ['ctx.tools', 'ctx.codeRuntime (execution time)', 'ctx.systemPrompt'],
    writes: ['tool/call', 'one tool/ptc-dispatch-start + tool/ptc-dispatch pair per bridged sub-call', 'tool/result'],
    // The registry's OWN tool: run_code exists only under a non-native mode
    // (the registry registers it in its constructor; the code runtime is read
    // at assembly/execution time, so the schema harvest needs none mounted).
    toolsConfig: { mode: 'ptc' },
    async mount() {},
    note:
      'Owned by the tool registry as a reserved transport outside filterable capability layers under `mode: ptc` / `mode: both` (see the PTC mode Agent Note). Under `ptc` it is the registry\'s only wire contribution; the other visible capabilities are declared in a generated SDK section in the loaded runtime\'s language, and a program calls them through bindings scheduled under the native concurrency contract (submission-ordered starts and policy; concurrency-safe bodies overlap up to `maxParallelSubCalls`) that re-enter the complete guarded tool pipeline and link each nested execution to this outer result.',
  },
  {
    pkg: '@eddym06/traceagent-tool-bash',
    dir: 'tool-bash',
    source: 'packages/shell/tool-bash/src/index.ts',
    requires: ['ctx.tools', 'ctx.shell', 'ctx.systemPrompt', 'ctx.shellEnv', 'ctx.jobs at call time for run_in_background'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalSubprocessRuntime)
      await ctx.plugin(BashEnvPlugin)
      await ctx.plugin(LocalBashExecutor)
      await ctx.plugin(ToolBash)
    },
    note:
      'The bash tool is the model-facing consumer of the bash executor seam. A `run_in_background` run registers with the generic `ctx.jobs` runtime and is collected/stopped through the `job_*` tools from `@eddym06/traceagent-tool-jobs`; the `enableRunInBackground` config (default true) removes the parameter entirely when disabled.',
  },
  {
    pkg: '@eddym06/traceagent-tool-present',
    dir: 'tool-present',
    source: 'packages/fs/tool-present/src/index.ts',
    requires: ['ctx.tools', 'ctx.fs', 'ctx.sessionProjections'],
    writes: ['tool/call', 'deliverables/presented after a successful final result', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(ToolPresent)
    },
    note: 'Deliveries belong to the calling Session; Web ui-deliverables supplies source-file opening and cards.',
  },
  {
    pkg: '@eddym06/traceagent-tool-pwsh',
    dir: 'tool-pwsh',
    source: 'packages/shell/tool-pwsh/src/index.ts',
    requires: ['ctx.tools', 'ctx.shell', 'ctx.systemPrompt', 'ctx.shellEnv', 'ctx.jobs at call time for run_in_background'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // The pwsh tool consumes the bash executor seam; the schema harvest
      // mounts the pwsh-local implementation so the inject resolves without
      // executing anything (registration never spawns a process).
      await ctx.plugin(LocalSubprocessRuntime)
      await ctx.plugin(BashEnvPlugin)
      await ctx.plugin(PwshLocalExecutor)
      await ctx.plugin(ToolPwsh)
    },
    note:
      'The pwsh tool is the PowerShell-dialect consumer of the bash executor seam for Windows compositions (a PowerShell executor such as `@eddym06/traceagent-pwsh-local` backs `ctx.shell`); it mirrors the bash tool call-for-call minus sandbox controls — `run_in_background` runs register with the generic `ctx.jobs` runtime and are collected/stopped through the `job_*` tools, and the managed `TA_*` environment comes from `@eddym06/traceagent-shell-env`. Each call runs in a fresh process (no persistent PTY session), with native `C:\\...` paths and `$env:NAME` variables.',
  },
  {
    pkg: '@eddym06/traceagent-tool-run-chain',
    dir: 'tool-run-chain',
    source: 'packages/shell/tool-run-chain/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'the bash or pwsh tool at call time', 'ctx.fs at call time for the verify recipe'],
    writes: ['tool/call', 'nested bash or pwsh tool calls', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(ToolRunChain)
    },
    note:
      'Each step is a nested call of the bash tool (pwsh where bash is not registered), dispatched through `ctx.tools.execute` with the chain call as its parent, so the sandbox, approvals, hooks, and checkpoints apply to every step as they do to a direct shell call. Permission presets ask once for the whole chain and read every step for the confirm-before rules.',
  },
  {
    pkg: '@eddym06/traceagent-tool-cordis',
    dir: 'tool-cordis',
    source: 'packages/extensions/tool-cordis/src/index.ts',
    requires: ['ctx.tools', 'ctx.dynamicCordisRunner'],
    writes: ['tool/call', 'tool/result', 'process-local dynamic package lifecycle'],
    async mount(ctx) {
      await ctx.plugin(CordisHostRunner)
      await ctx.plugin(ToolCordis)
    },
    note:
      'Not in any shipped tree (a deliberate opt-in — dynamic package code reaches the real runtime, see .agents/notes/implemented/feature/2026-07-08-self-referential-cordis-toolset.md). The toolset injects `ctx.dynamicCordisRunner` from `@eddym06/traceagent-cordis-host-runner`, which owns the definition registry and the vm sandbox; a composition missing it never activates the tools. A running package may register ADDITIONAL model-visible tools until it is stopped, undefined, or TA restarts; a full changed request header logs those tool-set changes.',
  },
  {
    pkg: '@eddym06/traceagent-tool-bash-persistent',
    dir: 'tool-bash-persistent',
    source: 'packages/shell/tool-bash-persistent/src/index.ts',
    requires: ['ctx.tools', 'ctx.terminals', 'an owning Agent at execution time'],
    writes: ['tool/call', 'PTY shell state', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(TerminalSessionService)
      await ctx.plugin(ToolBashPersistent)
    },
    note:
      'One owner-isolated persistent bash tool; deployment composition supplies the PTY backend and may override the model-facing environment description.',
  },
  {
    pkg: '@eddym06/traceagent-tool-pwsh-persistent',
    dir: 'tool-pwsh-persistent',
    source: 'packages/shell/tool-pwsh-persistent/src/index.ts',
    requires: ['ctx.tools', 'ctx.terminals', 'an owning Agent at execution time'],
    writes: ['tool/call', 'PTY shell state', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(TerminalSessionService)
      await ctx.plugin(ToolPwshPersistent)
    },
    note:
      'One owner-isolated persistent pwsh tool, the Windows counterpart of the persistent bash tool; deployment composition supplies a pwsh-dialect PTY backend and may override the model-facing environment description.',
  },
  {
    pkg: '@eddym06/traceagent-tool-str-replace-editor',
    dir: 'tool-str-replace-editor',
    source: 'packages/fs/tool-str-replace-editor/src/index.ts',
    requires: ['ctx.tools', 'ctx.fs'],
    writes: ['tool/call', 'fs/observed after view presence/absence, edit absence, or successful mutation', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(ToolStrReplaceEditor)
    },
    note:
      'Standalone view/create/unique literal replace/line insert tool over the filesystem seam; it composes with any shell or terminal API.',
  },
  {
    pkg: '@eddym06/traceagent-tool-fs',
    dir: 'tool-fs',
    source: 'packages/fs/tool-fs/src/index.ts',
    requires: ['ctx.tools', 'ctx.fs', 'ctx.systemPrompt', 'ctx.attachments (image-tool registration)', 'ctx.llm + an image-capable route (image-tool execution)'],
    writes: ['tool/call', 'fs/write-intent or fs/edit-intent for mutations', 'fs/observed after read presence/absence or successful file operation', 'durable attachment (read_image)', 'tool/result'],
    async mount(ctx) {
      // The tool needs `fs`; the bare provider is sufficient because policy
      // changes behavior, not schema shape. The catalog seam marker opts into
      // the attachments-conditional image schema without attachment I/O.
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(CatalogAttachmentStore)
      await ctx.plugin(ToolFs)
    },
    note:
      'The read-before-write/edit policy is added by `@eddym06/traceagent-fs-observation-policy` (an `fs/*` event-gate plugin, no schema change); a deployment that loads these tools is expected to also load it. The image tool is not registered without `ctx.attachments`; its schema is route-independent, and execution refuses unless the exact routed model declares image input.',
  },
  {
    pkg: '@eddym06/traceagent-tool-fs-search',
    dir: 'tool-fs-search',
    source: 'packages/fs/tool-fs-search/src/index.ts',
    requires: ['ctx.tools', 'ctx.subprocess', 'ctx.systemPrompt'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // The tools inject `subprocess` (search spawns the packaged ripgrep
      // binary through the seam, not ctx.fs); registration itself never
      // spawns, so the real local service is inert here. `ctx.spillStore` is
      // optional (read via ctx.get) and does not affect the schemas, so no
      // spill backend is mounted.
      await ctx.plugin(LocalSubprocessRuntime)
      await ctx.plugin(ToolFsSearch, { sampleOverCapGlobResults: true })
    },
    note:
      'glob and grep are unconditional discovery tools that spawn the packaged ripgrep binary (`@vscode/ripgrep`) through ctx.subprocess as ordinary foreground calls (never background jobs) — no host `rg` install and no shell layer. The catalog uses `sampleOverCapGlobResults: true`; deployments must choose that behavior explicitly. Capped results save the complete formatted list through the optional ctx.spillStore backend; returned locators are follow-up-readable/searchable when the backend exposes local paths in co-located deployments.',
  },
  {
    pkg: '@eddym06/traceagent-tool-terminal',
    dir: 'tool-terminal',
    source: 'packages/terminal/tool-terminal/src/index.ts',
    requires: ['ctx.tools', 'ctx.terminals', 'ctx.systemPrompt', 'ctx.jobs at call time for run_in_background'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(TerminalSessionService)
      await ctx.plugin(ToolPty)
    },
    note:
      'The six terminal tools are opt-in and complement one-shot shell/filesystem tools. `terminal_send(run_in_background: true)` registers with `ctx.jobs`; TUI, named key sequences, BEL, resize, auto-start, and cross-agent sharing are absent from the schema.',
  },
  {
    pkg: '@eddym06/traceagent-tool-goal',
    dir: 'tool-goal',
    source: 'packages/goal/tool-goal/src/index.ts',
    requires: ['ctx.tools', 'ctx.agents', 'ctx.goals', 'ctx.systemPrompt', 'a calling Agent in an authorized open turn'],
    writes: ['tool/call', 'goal/change for mutations', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(AgentRegistry)
      await ctx.plugin(GoalService)
      await ctx.plugin(ToolGoal)
    },
    note:
      'create, edit, pause, and resume require direct-human root authority; complete and blocked also accept the exact current goal round. The default blocked lower bound is three admitted rounds.',
  },
  {
    pkg: '@eddym06/traceagent-schedule',
    dir: 'schedule',
    source: 'packages/schedule/schedule/src/tools.ts',
    requires: ['ctx.tools', 'ctx.sessions', 'Session persistence', 'a future live root Agent'],
    writes: ['tool/call', 'schedule/change create or delete', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(SessionStore)
      const session = ctx.sessions.create(SessionId('tool-catalog-schedule'))
      const agent = { id: session.id, session } as Agent
      await mountCatalogChildScope(ctx, (childCtx) => {
        ToolSchedule.registerScheduleTools(ctx, childCtx, agent, () => {})
      }, agent, ['tools', 'systemPrompt'])
    },
    scope: ctx => catalogChildScopes.get(ctx) as Agent,
    note:
      'Registered only inside live root Agent scopes created after the opt-in Schedule plugin loads. '
      + 'Version 1 accepts after_seconds, explicit absolute at, and bounded fixed-rate every_seconds, '
      + 'and discloses session-local delivery; '
      + 'management reads and mutations require the shared Session persistence barrier.',
  },
  {
    pkg: '@eddym06/traceagent-agent-memory',
    dir: 'agent-memory',
    source: 'packages/memory/agent-memory/src/tools.ts',
    requires: ['ctx.tools', 'ctx.agentMemory', 'a future live root Agent'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(SessionStore)
      const session = ctx.sessions.create(SessionId('tool-catalog-agent-memory'))
      const agent = { id: session.id, session } as Agent
      await mountCatalogChildScope(ctx, (childCtx) => {
        ToolAgentMemory.registerAgentMemoryTools(ctx, childCtx, agent)
      }, agent, ['tools'])
    },
    scope: ctx => catalogChildScopes.get(ctx) as Agent,
    note:
      'Registered only inside live root Agent scopes created after the opt-in agent-memory plugin loads. '
      + 'Entries are durable KV records over the storage domain data form (not the session event log), '
      + 'scoped by the raw cwd of the owning session; each scope holds at most 40 entries of at most 2000 characters.',
  },
  {
    pkg: '@eddym06/traceagent-tool-lsp',
    dir: 'tool-lsp',
    source: 'packages/lsp/tool-lsp/src/index.ts',
    requires: ['ctx.tools', 'ctx.lsp', 'ctx.systemPrompt', 'ctx.fs (lsp_rename, lsp_code_action)', 'ctx.executionSafety (lsp_rename, lsp_code_action)',
      'ctx.editValidation (lsp_rename, lsp_code_action)'],
    writes: ['tool/call', 'fs/observed after a successful lsp_rename or lsp_code_action', 'tool/result'],
    async mount(ctx) {
      // The lsp tool registers from the seam alone; the schema does not depend on any provider.
      // lsp_rename and lsp_code_action write files, so they wait for the fs, execution-safety, and edit-validation seams.
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(LocalSubprocessRuntime)
      await ctx.plugin(ExecutionSafety)
      await ctx.plugin(EditValidation)
      await ctx.plugin(Lsp)
      await ctx.plugin(ToolLsp)
    },
    note:
      'The lsp tool keeps provider selection and language-server subprocesses behind ctx.lsp, so its model-visible schema stays stable across providers. Requires a registered provider (e.g. `@eddym06/traceagent-lsp-stdio`) at runtime; without one, a query returns the structured `LSP_UNAVAILABLE` error rather than changing the schema. lsp_rename asks the server for a rename edit and applies every file or none inside an execution-safety transaction; `preview` reports the files without writing.',
  },
  {
    pkg: '@eddym06/traceagent-tool-ralph',
    dir: 'tool-ralph',
    source: 'packages/workflow/tool-ralph/src/index.ts',
    requires: ['ctx.tools', 'ctx.workflowEngine', 'ctx.subagents', 'ctx.systemPrompt', 'a calling Agent (exec.agent parents every fresh round)'],
    writes: ['tool/call', 'tool/result', 'workflow and child session events during execution'],
    async mount(ctx) {
      await ctx.plugin(SubagentRuntime)
      registerCatalogSubagentProvider(ctx, 'mock')
      await ctx.plugin(VmWorkflowEngine, { provider: 'mock' })
      await ctx.plugin(ToolRalph, { subagentProvider: 'mock' })
    },
    note:
      'A fixed foreground workflow starts one fresh structured child per round; the model selects only the immutable objective and an optional round cap.',
  },
  {
    pkg: '@eddym06/traceagent-tool-skill',
    dir: 'tool-skill',
    source: 'packages/skill/tool-skill/src/index.ts',
    requires: ['ctx.tools', 'ctx.agents', 'ctx.skills'],
    writes: ['tool/call', 'tool/result', 'user/message replacement catalogs via agent.inject()'],
    async mount(ctx) {
      await ctx.plugin(AgentRegistry)
      await ctx.plugin(SkillRegistry)
      await ctx.plugin(SkillFileSystem, {
        taHome: resolve(root, '.tmp/tool-catalog/.ta'),
        agentsHome: resolve(root, '.tmp/tool-catalog/.agents'),
      })
      await ctx.plugin(ToolSkill)
    },
  },
  {
    pkg: '@eddym06/traceagent-tool-peer-sessions',
    dir: 'tool-peer-sessions',
    source: 'packages/session-query/tool-peer-sessions/src/index.ts',
    requires: ['ctx.tools', 'ctx.sessionQuery', 'a calling Agent'],
    writes: ['tool/call', 'approval/asked before the first read of another project and before each message or project', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(SessionStore)
      await ctx.plugin(SqliteSessionQueryEngine, { path: ':memory:' })
      ctx.provide('sessionMailbox', {} as never)
      ctx.provide('sessionController', {} as never)
      ctx.provide('workspaceController', {} as never)
      ctx.provide('workspaceRegistry', {} as never)
      await ctx.plugin(ToolPeerSessions)
    },
    note:
      'What was said and done in other sessions, without tool outputs, reasoning or injected context, and messages to their agents. `message_session` exists only where `ctx.sessionMailbox` does, and `turn_into_project`, which moves a quick-start conversation to a folder of its own after the turn, only where Workspaces and the Session Controller do.',
  },
  {
    pkg: '@eddym06/traceagent-tool-session-query',
    dir: 'tool-session-query',
    source: 'packages/session-query/tool-session-query/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.sessionQuery', 'a calling Agent for workspace authority'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(SessionStore)
      await ctx.plugin(SqliteSessionQueryEngine, { path: ':memory:' })
      await ctx.plugin(ToolSessionQuery)
    },
    note:
      'The five read-only tools hide provider cursors and authorize every result from the immutable calling agent session. The package is opt-in; compositions that need enforced deadlines or bounded inline output also mount the generic timeout or spill policies.',
  },
  {
    pkg: '@eddym06/traceagent-tool-subagent',
    dir: 'tool-subagent',
    source: {
      list_subagent_models: 'packages/subagent/tool-subagent/src/list-models.ts',
      subagent: 'packages/subagent/tool-subagent/src/index.ts',
    },
    requires: ['ctx.tools', 'ctx.subagents', 'ctx.systemPrompt', 'ctx.llm for model discovery and selected-route validation'],
    writes: ['tool/call', 'tool/result', 'child session events through the chosen provider'],
    shippedNames: ['subagent', 'subagent_fork'],
    async mount(ctx) {
      await ctx.plugin(SubagentRuntime)
      await ctx.plugin(LlmRuntime)
      registerCatalogSubagentProvider(ctx, 'mock')
      await ctx.plugin(ToolSubagent, { provider: 'mock' })
      registerListSubagentModels(ctx, { routes: [{ provider: 'mock', model: 'mock' }] })
    },
    note:
      'The registered delegation name is the load-time `toolName` config (default `subagent`); the default schema above has model selection off, while the discovery schema is shown as the fixed companion available in an enabled Session. Web presets sample the Plugins preference for each new top-level Session and preserve that decision for its child Sessions; `subagent_fork` remains fixed-route. Each instance independently controls whether it reads model-selection settings and its background behavior through `modelSelectionSettings`, `backgroundMode`, and `enableRunInBackground`.',
  },
  {
    pkg: '@eddym06/traceagent-tool-subagent-control',
    dir: 'tool-subagent-control',
    source: {
      agent_access: 'packages/subagent/tool-subagent-control/src/access.ts',
      interrupt_agent: 'packages/subagent/tool-subagent-control/src/index.ts',
      list_agents: 'packages/subagent/tool-subagent-control/src/list-agents.ts',
      send_message: 'packages/subagent/tool-subagent-control/src/index.ts',
      agent_status: 'packages/subagent/tool-subagent-control/src/lead.ts',
      agent_restrict: 'packages/subagent/tool-subagent-control/src/lead.ts',
      agent_delete: 'packages/subagent/tool-subagent-control/src/lead.ts',
    },
    requires: ['ctx.tools', 'ctx.subagents', 'ctx.agents and ctx.sessionProjections (list_agents only)'],
    writes: ['tool/call', 'tool/result', 'child session events through ctx.subagents'],
    async mount(ctx) {
      await ctx.plugin(SubagentRuntime)
      await ctx.plugin(LocalJobRegistry)
      await ctx.plugin(AgentRegistry)
      await ctx.plugin(SessionStore)
      await ctx.plugin(ToolSubagentControl)
      await ctx.plugin(ToolSubagentListAgents)
      await ctx.plugin(ToolSubagentAccess)
    },
    note:
      'The globally named control tools over continuable background subagents: provider-bound `tool-subagent` instances register distinct delegation tools, while this package registers `send_message` and `interrupt_agent` once, plus `list_agents` from its separately loaded `/list-agents` plugin (whose catalog rows use the sessionProjections and live Agent registries), and `agent_access` from its separately loaded `/access` plugin. `agent_status`, `agent_restrict`, and `agent_delete` (from `/lead.ts`) let any agent manage exactly the agents it deployed, directly or through other agents; an agent that merely coexists with another is invisible to it.',
  },
  {
    pkg: '@eddym06/traceagent-tool-jobs',
    dir: 'tool-jobs',
    source: 'packages/jobs/tool-jobs/src/index.ts',
    requires: ['ctx.tools', 'ctx.jobs', 'ctx.systemPrompt'],
    writes: ['tool/call', 'tool/result', 'user/message via agent.inject() for background completion notices'],
    async mount(ctx) {
      await ctx.plugin(LocalJobRegistry)
      await ctx.plugin(ToolTasks)
    },
    note:
      'The kind-agnostic background-job controller: background bash commands, PTY sends, and subagents are read, listed, and killed through the same three tools. Loading the plugin attaches the controller that arms producers\' `ctx.jobs.start()`.',
  },
  {
    pkg: '@eddym06/traceagent-experimental-tool-agent-team',
    dir: 'tool-agent-team',
    source: 'packages/experimental/tool-agent-team/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.agentTeams', 'an exact live Team member Agent'],
    writes: ['tool/call', 'team/member', 'team/message/queued', 'team/message/delivered', 'team/task', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(AgentRegistry)
      await ctx.plugin(SessionStore)
      const session = ctx.sessions.create(SessionId('tool-catalog-team-lead'))
      let agent!: Agent
      const membership = {
        get root() { return agent },
        id: session.id,
        role: 'lead' as const,
        name: 'lead',
      }
      ctx.provide('agentTeams', {
        tryMembership: (candidate: Agent) => candidate === agent ? membership : undefined,
        membership: () => membership,
      } as unknown as TeamService)
      await ctx.plugin(Object.assign((inner: Context) => {
        agent = {
          id: session.id,
          session,
          options: {},
          status: 'idle',
        } as unknown as Agent
        Object.assign(agent, { ctx: createScope(inner, agent).ctx })
        inner.agents.register(agent)
      }, { inject: ['tools', 'systemPrompt', 'agents', 'agentTeams'] }))
      await ctx.plugin(ToolTeam)
      catalogChildScopes.set(ctx, agent)
    },
    scope: ctx => catalogChildScopes.get(ctx) as Agent,
    note:
      'All nine tools are scoped to implicit Team Leads and durable teammates. The shipped ta-base bundle keeps the package disabled; the documented Agent Teams profile patch enables it while disabling the legacy continuable-child control names.',
  },
  {
    pkg: '@eddym06/traceagent-tool-todo',
    dir: 'tool-todo',
    source: 'packages/todo/tool-todo/src/index.ts',
    requires: ['ctx.tools', 'owning Agent session'],
    writes: ['tool/call', 'todo/write', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(ToolTodo, { allowParallelInProgress: true })
    },
    note:
      'todo_write is session-owned state; UIs render the latest todo/write event as a checklist. `allowParallelInProgress` is required with no default, so the catalog states its choice: `true`, whose description invites several `in_progress` items. A deployment choosing `false` receives the same tool with a description asking for exactly one active task.',
  },
  {
    pkg: '@eddym06/traceagent-tool-workflow',
    dir: 'tool-workflow',
    source: 'packages/workflow/tool-workflow/src/index.ts',
    requires: ['ctx.tools', 'ctx.workflowEngine', 'ctx.systemPrompt', 'a calling Agent (exec.agent parents the script children)'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // The tool injects `workflows`; boot the vm engine over a scripted
      // subagent provider to satisfy it. The schema does not depend on which
      // provider backs the engine.
      await ctx.plugin(SubagentRuntime)
      registerCatalogSubagentProvider(ctx, 'mock')
      await ctx.plugin(VmWorkflowEngine, { provider: 'mock' })
      await ctx.plugin(ToolWorkflow)
    },
  },
  {
    pkg: '@eddym06/traceagent-tool-web',
    dir: 'tool-web',
    source: 'packages/web/tool-web/src/index.ts',
    requires: ['ctx.tools', 'ctx.web', 'ctx.systemPrompt'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // Mount search and fetch providers so both tools register. Their schemas
      // do not depend on provider identity or availability.
      await ctx.plugin(WebRuntime)
      await ctx.plugin(WebSearchExa)
      await ctx.plugin(WebFetchLocal)
      await ctx.plugin(ToolWeb)
    },
    note:
      'web_search and web_fetch keep provider selection behind ctx.web so model-visible schemas stay stable across backend swaps.',
  },
  {
    pkg: '@eddym06/traceagent-tool-browser',
    dir: 'tool-browser',
    source: 'packages/browser/tool-browser/src/tools.ts',
    requires: ['ctx.tools', 'ctx.browser', 'ctx.fs'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // The shared browser service only launches Chromium on first use, so mounting it harvests schemas without a browser.
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(BrowserService, { recordToDisk: false })
      await ctx.plugin(ToolBrowser, { allowEval: true, allowCdp: true })
    },
    note:
      'browser_eval exists only when the tool plugin sets allowEval and browser_cdp only with allowCdp; navigation to a new host, form submission, file upload, browser_eval and browser_cdp ask for approval, browser_cdp accepts only read-only protocol methods, and browser_upload reads only files inside the workspace.',
  },
  {
    pkg: '@eddym06/traceagent-tool-extras',
    dir: 'tool-extras',
    source: 'packages/fs/tool-extras/src/index.ts',
    requires: ['ctx.tools', 'ctx.fs', 'ctx.subprocess'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // Every command runs through ctx.subprocess when a tool executes; registration spawns nothing.
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(LocalSubprocessRuntime)
      await ctx.plugin(ToolExtras)
    },
    note:
      'read_document converts office and binary files to Markdown through the markitdown command, and the port tools inspect or free a busy local TCP port, all through ctx.subprocess.',
  },
  {
    pkg: '@eddym06/traceagent-tool-ast-grep',
    dir: 'tool-ast-grep',
    source: 'packages/fs/tool-ast-grep/src/index.ts',
    requires: ['ctx.tools', 'ctx.fs', 'ctx.subprocess', 'ctx.systemPrompt', 'ctx.executionSafety', 'ctx.editValidation'],
    writes: ['tool/call', 'fs/observed after a successful operation', 'tool/result'],
    async mount(ctx) {
      // Paths are resolved and contained through ctx.fs before the packaged
      // ast-grep binary runs; registration itself spawns nothing.
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(LocalSubprocessRuntime)
      await ctx.plugin(ExecutionSafety)
      await ctx.plugin(EditValidation)
      await ctx.plugin(ToolAstGrep)
    },
    note:
      'ast_search reads code by syntax structure through the packaged ast-grep binary, so comments, strings, and same-named identifiers cannot produce false matches. ast_replace rewrites matched nodes from the same pattern vocabulary inside an execution-safety transaction, applying every file or none, and `preview` rolls a validated plan back instead of publishing it.',
  },
  {
    pkg: '@eddym06/traceagent-tool-scout',
    dir: 'tool-scout',
    source: 'packages/fs/tool-scout/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.fs'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(ToolScout)
    },
    note:
      'scout walks the workspace (or one folder in it) through ctx.fs within a depth and entry budget, passing over dependency, build, cache, and hidden folders, reads only manifest files, and returns one map. The map is kept per session and folder until `refresh: true`; nothing is written.',
  },
  {
    pkg: '@eddym06/traceagent-tool-api-lookup',
    dir: 'tool-api-lookup',
    source: 'packages/fs/tool-api-lookup/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.fs'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(ToolApiLookup)
    },
    note:
      'api_lookup finds an installed package through ctx.fs, in node_modules from the given folder up to the workspace root or in a Python virtual environment, and returns its version and exported signatures read from its type declarations, its @types package, its JavaScript entry, or its Python modules; with `symbol` it returns one export in full. Nothing is written and nothing is fetched from the network.',
  },
  {
    pkg: '@eddym06/traceagent-tool-trace-resolve',
    dir: 'tool-trace-resolve',
    source: 'packages/fs/tool-trace-resolve/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.fs'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(ToolTraceResolve)
    },
    note:
      'trace_resolve parses the frames of a Node, browser, Python, or test-runner stack trace, finds each file through ctx.fs (trying shorter tails of a path from another machine), follows its sourceMappingURL or sibling .map to the original source, and returns the code around each frame. Frames in node_modules and runtime internals are hidden unless asked for. Nothing is written and nothing is fetched from the network.',
  },
  {
    pkg: '@eddym06/traceagent-tool-data-peek',
    dir: 'tool-data-peek',
    source: 'packages/fs/tool-data-peek/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.fs'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(ToolDataPeek)
    },
    note:
      'data_peek reads a JSON, JSON Lines, YAML, CSV/TSV, or SQLite file through ctx.fs and returns its structure (keys and types with how often each appears, array lengths, column types, tables and row counts) and a few sample rows. JSON Lines and delimited text are streamed, and SQLite is read page by page with its own reader, so neither is held whole. Nothing is written.',
  },
  {
    pkg: '@eddym06/traceagent-tool-audio',
    dir: 'tool-audio',
    source: 'packages/audio/tool-audio/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.fs', 'ctx.audio', 'ctx.browser (optional, for audio_browser_listen)'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(LocalSubprocessRuntime)
      await ctx.plugin(AudioRuntime)
      await ctx.plugin(AudioLocal)
      await ctx.plugin(ToolAudio)
    },
    note:
      'audio_inspect, audio_events, and audio_transcribe read an audio file through ctx.fs (within maxFileBytes) and hand its bytes to ctx.audio, which measures levels, silence, clipping, spectrum, and event segments, or transcribes through the configured provider. audio_browser_listen records a bounded clip of what the agent browser\'s active page plays through the audio tap tool-browser installs, and analyses it in the same call. Nothing is written to the workspace; a saved clip goes to a temporary folder removed with the plugin scope.',
  },
  {
    pkg: '@eddym06/traceagent-tool-bisect',
    dir: 'tool-bisect',
    source: 'packages/shell/tool-bisect/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'the bash or pwsh tool at call time'],
    writes: ['tool/call', 'a nested bash or pwsh tool call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(ToolBisect)
    },
    note:
      'bisect writes one script that runs `git bisect run` with the given command in a detached worktree under the repository\'s git directory, and dispatches it as one nested call of the bash tool (pwsh where bash is not registered) through `ctx.tools.execute`, so the sandbox, approvals, and hooks apply as they do to a direct shell call. The user\'s working tree, index, branch, and bisect state are never touched, and the worktree is removed at the end.',
  },
  {
    pkg: '@eddym06/traceagent-tool-ci-doctor',
    dir: 'tool-ci-doctor',
    source: 'packages/shell/tool-ci-doctor/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'the bash or pwsh tool and a signed-in gh at call time'],
    writes: ['tool/call', 'nested bash or pwsh tool calls', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(ToolCiDoctor)
    },
    note:
      'Reads the newest commit\'s failed GitHub Actions jobs with gh, through nested shell calls, and marks each error new, already failing on the default branch, also failing on other branches, or likely flaky.',
  },
  {
    pkg: '@eddym06/traceagent-tool-probe',
    dir: 'tool-probe',
    source: 'packages/shell/tool-probe/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.subprocess', 'ctx.sandboxPolicy', 'ctx.sandbox when the access mode confines', 'node, python, or the compiler on PATH at call time'],
    writes: ['tool/call', 'nested bash or pwsh tool calls for compiled languages', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalSubprocessRuntime)
      ctx.provide('sandboxPolicy', {
        resolve: () => ({ mode: 'danger-full-access', workspaceRoot: process.cwd(), sessionId: 'tool-catalog' }),
      } as never)
      await ctx.plugin(ToolProbe)
    },
    note:
      'probe keeps one Node (also TypeScript) and one Python process per session, started under the session\'s access mode through the sandbox and closed at session end, after a quiet spell, on reset, or when the access mode changes. C, C++, Go, Rust, and Java snippets are built into a temporary folder and run once through one nested call of the bash tool (pwsh where bash is not registered), so the sandbox, approvals, and hooks apply as they do to a direct shell call.',
  },
  {
    pkg: '@eddym06/traceagent-tool-perf-profile',
    dir: 'tool-perf-profile',
    source: 'packages/shell/tool-perf-profile/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'the bash or pwsh tool and node or python on PATH at call time'],
    writes: ['tool/call', 'a nested bash or pwsh tool call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(ToolPerfProfile)
    },
    note:
      'perf_profile runs the command as written in one nested call of the bash tool (pwsh where bash is not registered), with NODE_OPTIONS=--cpu-prof or a cProfile start-up file on PYTHONPATH so every Node or Python process it starts writes a profile into a temporary folder. The same call sums the profiles into the top functions by self or total time and removes the folder, so the sandbox, approvals, and hooks apply as they do to a direct shell call.',
  },
  {
    pkg: '@eddym06/traceagent-tool-codemod',
    dir: 'tool-codemod',
    source: 'packages/fs/tool-codemod/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.subprocess', 'ctx.fs', 'ctx.executionSafety', 'ctx.editValidation'],
    writes: ['tool/call', 'fs/observed after an applied codemod', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(LocalSubprocessRuntime)
      await ctx.plugin(ExecutionSafety)
      await ctx.plugin(EditValidation)
      await ctx.plugin(ToolCodemod)
    },
    note:
      'codemod runs a sequence of ast-grep rewrites and JavaScript regex replacements, in order, over the files ripgrep lists under the given paths and globs (so git-ignored files are skipped); regex steps run in a worker thread with a time limit. A call without `apply` writes nothing and returns the diff with a preview id hashed from the arguments and every changed file; a call whose `apply` matches that id publishes every file through one execution-safety transaction after edit-validation, and a stale id returns a new preview instead.',
  },
  {
    pkg: '@eddym06/traceagent-tool-migrate-check',
    dir: 'tool-migrate-check',
    source: 'packages/fs/tool-migrate-check/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.fs'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(ToolMigrateCheck)
    },
    note:
      'migrate_check finds an installed package the way api_lookup does, reads the changelog shipped with it through ctx.fs, keeps the notes after `from` up to the installed version, and searches the workspace code files that import the package for the names its breaking notes mention. Nothing is written and nothing is fetched from the network.',
  },
  {
    pkg: '@eddym06/traceagent-tool-test-impact',
    dir: 'tool-test-impact',
    source: 'packages/shell/tool-test-impact/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.fs', 'the bash or pwsh tool and git on PATH at call time'],
    writes: ['tool/call', 'nested bash or pwsh tool calls', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(ToolTestImpact)
    },
    note:
      'test_impact lists the changed, untracked, and workspace files in one nested call of the bash tool (pwsh where bash is not registered), reads the code files through ctx.fs, follows the imports of each test file back to the changes, and runs only the affected test files with the project\'s runner in one more nested call for each language, so the sandbox, approvals, and hooks apply as they do to a direct shell call.',
  },
  {
    pkg: '@eddym06/traceagent-tool-snapshot-review',
    dir: 'tool-snapshot-review',
    source: 'packages/fs/tool-snapshot-review',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.fs'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(ToolSnapshotReview)
    },
    note:
      'snapshot_review searches the workspace through ctx.fs for -actual images with an -expected (or -reference, -baseline, snap) image beside them, decodes each pair with sharp, groups the changed pixels into regions, and splits the snapshots into the changes named in `expected`, odd ones, and noise. Nothing is written.',
  },
  {
    pkg: '@eddym06/traceagent-tool-env-doctor',
    dir: 'tool-env-doctor',
    source: 'packages/shell/tool-env-doctor',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'the pwsh or bash tool at call time'],
    writes: ['tool/call', 'nested pwsh or bash tool calls', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(ToolEnvDoctor)
    },
    note:
      'env_doctor runs one read-only script through the session\'s pwsh (or bash) tool as a child call: it prints the operating system, the shell, the PATH entries, where each tool is found and its version, PowerShell\'s execution policy, git\'s line ending settings and the files with line ending problems, and the Windows long path setting. Nothing is changed.',
  },
  {
    pkg: '@eddym06/traceagent-tool-change-proposal',
    dir: 'tool-change-proposal',
    source: 'packages/session/tool-change-proposal/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.changeProposals', 'ctx.approval at call time for env_files'],
    writes: ['tool/call', 'proposal/state for each step of the comparison', 'approval/request and approval/response for env_files', 'tool/result'],
    async mount(ctx) {
      // The schema does not depend on the service, which would need a shell, a browser, and a session.
      ctx.provide('changeProposals', {} as never)
      await ctx.plugin(ToolChangeProposal)
    },
    note:
      'preview_change never writes the project: the edits go into a copy, the current and the changed version are started and captured, and the user applies or discards the result. The call returns when the comparison is ready, with the share of each screen that changed and the first words of the page; the decision arrives later as a notice.',
  },
  {
    pkg: '@eddym06/traceagent-tool-envylock',
    dir: 'tool-envylock',
    source: 'packages/credentials/tool-envylock/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.envylock', 'ctx.shellEnv', 'ctx.approval at call time', 'the pwsh or bash tool at call time'],
    writes: ['tool/call', 'approval/request and approval/response when a use needs consent', 'nested pwsh or bash tool calls', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(SessionStore)
      await ctx.plugin(AgentRegistry)
      await ctx.plugin(BashEnvPlugin)
      await ctx.plugin(EnvyLockService, { taHome: resolve('node_modules/.cache/ta-tool-catalog') })
      await ctx.plugin(ToolEnvyLock)
    },
    note:
      'The seven tools take and return names of values the user typed into a private form or keeps in a .env file; no parameter or result field carries a value. envylock_run lends the values to one nested shell call as environment variables, envylock_http has the harness send the request, and both ask the user for a use the form did not already allow. envylock_env_check explains what is wrong in the .env files, and envylock_test asks a known service whether it accepts a key.',
  },
  {
    pkg: '@eddym06/traceagent-tool-multi-file-edit',
    dir: 'tool-multi-file-edit',
    source: 'packages/fs/tool-multi-file-edit/src/index.ts',
    requires: ['ctx.tools', 'ctx.fs', 'ctx.executionSafety', 'ctx.systemPrompt', 'ctx.editValidation'],
    writes: ['tool/call', 'fs/observed after a successful operation', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(LocalSubprocessRuntime)
      await ctx.plugin(ExecutionSafety)
      await ctx.plugin(EditValidation)
      await ctx.plugin(ToolMultiFileEdit)
    },
    note:
      'multi_file_edit applies one exact literal replacement across explicitly named files inside an execution-safety transaction: a stale, missing, or non-matching entry restores every file it already touched. `preview` runs the same validation and rolls back, reporting the affected files without publishing changes.',
  },
  {
    pkg: '@eddym06/traceagent-tool-extras',
    dir: 'tool-extras',
    source: 'packages/fs/tool-extras/src/index.ts',
    requires: ['ctx.tools', 'ctx.subprocess', 'ctx.fs'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LocalFileSystem)
      await ctx.plugin(LocalSubprocessRuntime)
      await ctx.plugin(ToolExtras)
    },
    note:
      'read_document converts PDF, Office, HTML, and other binary or semi-structured documents to Markdown through the `markitdown` command (preferring the copy the installer places under the harness home, falling back to PATH). ports lists a bounded set of listening and free local TCP ports, reports the process behind named ports (command line, parent, start time, connections), and frees a busy port, refusing to ever stop the harness process or its parent. trace_prepare writes a small runner for a Node.js or Python program and returns the instrumented command for the model to run itself through its own shell tool, so the sandbox and approval policy still apply; trace_report renders the resulting call counts (Node) or call order (Python) and any failure.',
  },
]

/** One package's contribution to the catalog: its schemas plus attribution. */
interface CatalogPackage {
  pkg: string
  sources: Readonly<Record<string, string>>
  requires: string[]
  writes: string[]
  shippedNames?: string[]
  schemas: ToolSchema[]
  /** A deployment note (see {@link ToolPackage.note}), rendered after the tools. */
  note?: string
}

/** The whole catalog: one entry per booted tool package, in manifest order. */
export type ToolCatalog = CatalogPackage[]

/**
 * Assert the boot manifest covers every shipped tool package on disk (a
 * `tool-*` leaf under `packages/`).
 * Booting has no source declaration to enumerate, so this glob restores the
 * "a new tool cannot be silently undocumented" guarantee: an unlisted package
 * fails the generator (and the freshness gate) until it is added to
 * {@link TOOL_PACKAGES}. Exported for a direct negative test.
 *
 * `scanRoot` defaults to the repo root; a test may point it at a fixture tree.
 */
export function assertManifestComplete(packages: ToolPackage[] = TOOL_PACKAGES, scanRoot: string = root): void {
  const onDisk = globSync('packages/*/tool-*', { cwd: scanRoot }).map(p => basename(p)).sort()
  const listed = new Set(packages.map(p => p.dir))
  const missing = onDisk.filter(dir => !listed.has(dir))
  if (missing.length > 0) {
    throw new Error(
      `gen-tool-catalog: ${missing.length} tool package(s) not in the boot manifest: ${missing.join(', ')}. `
      + 'Add each to TOOL_PACKAGES in scripts/gen-tool-catalog.ts so its schema is catalogued.',
    )
  }
}

/**
 * Assert one manifest entry actually registered a tool.
 *
 * A tool package that boots without registering anything is a broken boot, not
 * an empty catalog section. The usual cause is an `inject` the entry's `mount`
 * does not satisfy: cordis leaves the plugin PENDING, every step here still
 * succeeds, and the generator writes a catalog missing that package's tools.
 * The freshness gate stays green because regeneration reproduces the omission.
 * {@link assertManifestComplete} cannot see this: the
 * package IS listed, it just contributed nothing.
 * @param entry - the manifest entry that was booted.
 * @param harvested - how many schemas its boot registered.
 * @throws when the boot registered no tool at all.
 */
export function assertToolsHarvested(entry: ToolPackage, harvested: number): void {
  if (harvested > 0) return
  throw new Error(
    `gen-tool-catalog: ${entry.pkg} booted without registering a single tool. `
    + 'Its plugin is most likely PENDING on a service this manifest entry does not mount — '
    + `compare the plugin's inject with mount() and requires: ${entry.requires.join(', ')}.`,
  )
}

/**
 * Boot each tool package on a fresh Context and harvest its model-facing
 * schemas. A fresh Context per package keeps attribution clean (each entry's
 * schemas come from exactly that package) and isolates a boot failure to its
 * own entry. Disposed after harvest so no executor/provider outlives the run.
 */
export async function collectToolCatalog(packages: ToolPackage[] = TOOL_PACKAGES): Promise<ToolCatalog> {
  assertManifestComplete(packages)
  const catalog: ToolCatalog = []
  for (const entry of packages) {
    const ctx = new Context()
    // Dispose in `finally` so a throw from `mount`/`schemas()` after earlier
    // plugins mounted still tears the context down (no leaked executor/provider
    // fiber) — the repo's "dispose must reach quiescence" rule.
    try {
      await ctx.plugin(SessionProjectionRegistry)
      await ctx.plugin(SystemPrompt)
      await ctx.plugin(ToolRuntime, entry.toolsConfig ?? {})
      await entry.mount(ctx)
      const schemas = ctx.tools.schemas(entry.scope?.(ctx)).sort((a, b) => a.name.localeCompare(b.name))
      assertToolsHarvested(entry, schemas.length)
      catalog.push({
        pkg: entry.pkg,
        sources: Object.fromEntries(schemas.map(schema => [
          schema.name,
          toolSource(entry, schema.name),
        ])),
        requires: entry.requires,
        writes: entry.writes,
        schemas,
        ...entry.shippedNames !== undefined ? { shippedNames: entry.shippedNames } : {},
        ...entry.note !== undefined ? { note: entry.note } : {},
      })
    } finally {
      await ctx.fiber.dispose()
    }
  }
  return catalog
}

/** Resolve one harvested tool to the plugin source that registered it. */
function toolSource(entry: ToolPackage, toolName: string): string {
  if (typeof entry.source === 'string') return entry.source
  const source = entry.source[toolName]
  if (source === undefined) {
    throw new Error(
      `gen-tool-catalog: ${entry.pkg} has no source mapping for harvested tool ${toolName}`,
    )
  }
  return source
}

/**
 * Escape a raw `<` in model-facing prose so the docs site's Vue compiler does
 * not read a tag such as `<svg>` as unclosed HTML. Code spans keep their text.
 */
function escapeProseAngles(text: string): string {
  return text.split(/(`[^`]*`)/).map(part => part.startsWith('`') ? part : part.replace(/</g, '&lt;')).join('')
}

/** Render one tool's entry: name, description, JSON-Schema parameters, source. */
function renderTool(schema: ToolSchema, source: string): string[] {
  const out = [`### \`${schema.name}\``, '']
  if (schema.description) out.push(escapeProseAngles(schema.description), '')
  out.push('```json', JSON.stringify(schema.parameters, null, 2), '```', '')
  out.push(`Source: [\`${source}\`](../${source})`, '')
  return out
}

function codeList(values: string[] | undefined): string {
  return values?.length ? values.map(value => `\`${value}\``).join(', ') : '-'
}

function tableCell(value: string | undefined): string {
  return value ? value.replace(/\|/g, '\\|').replace(/\n/g, '<br>') : '-'
}

/** Render the full catalog (pure, deterministic given the manifest-ordered input). */
export function render(catalog: ToolCatalog): string {
  const lines: string[] = [
    '<!-- Generated by scripts/gen-tool-catalog.ts — do not edit by hand.',
    '     Run `pnpm run gen-tool-catalog` to regenerate. -->',
    '',
    '# Tool Schema Catalog',
    '',
    'Every model-facing tool a shipped plugin contributes to `ctx.tools`: the `name`, `description`, and JSON-Schema `parameters` the model receives via the system-prompt assembly. It complements the [subsystem pages](subsystems/core.md) (the types plus each page\'s generated Cordis API region) — this page is the *tools* the agent is offered.',
    '',
    'This file is GENERATED and verified fresh by `pnpm run verify-tool-catalog` (part of `doc-sync`) — do not edit it by hand. Unlike the cordis catalog (a pure source-AST pass), this generator BOOTS each tool plugin on a real context and reads `ctx.tools.schemas()`, because a tool schema is not statically knowable (runtime-spread enums, concatenated descriptions, config-driven names, raw-JSON-Schema MCP tools). A completeness guard globs `packages/*/tool-*` and fails if any package is missing from the generator\'s boot manifest, so a new tool cannot be silently undocumented.',
    '',
    'Scope: shipped product tools under `packages/*/tool-*`, each booted with its DEFAULT config, except where a Config field is REQUIRED with no default — there the generator must choose, and the per-package note records which branch this page shows. The registered tool NAME can be a load-time config (e.g. `tool-subagent`\'s `toolName`), so a deployment may expose a package under a different or additional name — a per-package note records those shipped aliases where they exist. The `examples/` demo tools (e.g. `echo`) are excluded, matching the cordis catalog\'s packages-only scope.',
    '',
    '## Tool Package Map',
    '',
    'This table connects model-visible tool names to the plugin package and service seams behind them. Exact JSON Schemas follow in the package sections below.',
    '',
    '| Tool package | Model-visible names | Requires | Writes / affects | Shipped aliases | Deployment note |',
    '| --- | --- | --- | --- | --- | --- |',
    ...catalog.map(entry => `| \`${entry.pkg}\` | ${codeList(entry.schemas.map(schema => schema.name))} | ${codeList(entry.requires)} | ${codeList(entry.writes)} | ${codeList(entry.shippedNames)} | ${tableCell(entry.note)} |`),
    '',
  ]
  for (const entry of catalog) {
    lines.push(`<a id="${githubSlug(entry.pkg)}"></a>`, '', `## \`${entry.pkg}\``, '')
    for (const schema of entry.schemas) {
      // Collection validated that every harvested schema has a source.
      const source = entry.sources[schema.name] as string
      lines.push(...renderTool(schema, source))
    }
    if (entry.note) lines.push(entry.note, '')
  }
  return lines.join('\n')
}

/** CLI entry: default writes the catalog, `--check` fails if the committed copy
 * is stale. Guarded behind an entry-point check so importing this module for
 * tests neither regenerates the committed file nor calls process.exit. */
async function main(): Promise<void> {
  const content = render(await collectToolCatalog())
  if (process.argv.includes('--check')) {
    let committed: string | null = null
    try {
      committed = readFileSync(resolve(root, OUT), 'utf8')
    } catch {
      // Only ENOENT (not yet generated) is expected; a present-but-unreadable
      // file is not a state this repo produces. Either way the remedy is the
      // same — regenerate — so treat a read failure as "stale".
      committed = null
    }
    if (committed === content) {
      console.log(`gen-tool-catalog: ${OUT} is up to date.`)
      process.exit(0)
    }
    console.error(`gen-tool-catalog: ${OUT} is stale. Run \`pnpm run gen-tool-catalog\` and commit ${OUT}.`)
    const committedLines = committed?.split('\n') ?? []
    const generatedLines = content.split('\n')
    const lineCount = Math.max(committedLines.length, generatedLines.length)
    for (let index = 0; index < lineCount; index += 1) {
      if (committedLines[index] === generatedLines[index]) continue
      console.error(`gen-tool-catalog: first difference at line ${index + 1}`)
      console.error(`  committed: ${JSON.stringify(committedLines[index])}`)
      console.error(`  generated: ${JSON.stringify(generatedLines[index])}`)
      break
    }
    process.exit(1)
  }

  writeFileSync(resolve(root, OUT), content)
  console.log(`gen-tool-catalog: wrote ${OUT}.`)
}

if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) {
  await main()
}
