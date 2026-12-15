/**
 * External coding agents as subagents. The `external-agents` settings section says which agents to use; each
 * enabled one that is found gets its provider and its own `subagent_<name>` tool, and the settings card reads
 * what this computer has through the `externalAgents` Remote.
 * @module @eddym06/traceagent-host-external-agents
 */

import { homedir } from 'node:os'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type {} from '@eddym06/traceagent-settings'
import type {} from '@eddym06/traceagent-subagent'
import type {} from '@eddym06/traceagent-subprocess'
import type {} from '@eddym06/traceagent-system-prompt'
import * as toolSubagent from '@eddym06/traceagent-tool-subagent'
import type {} from '@eddym06/traceagent-tools'
import { Remote, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import { EXTERNAL_AGENTS, externalToolName, type ExternalAgentEntry } from './catalog.ts'
import { detectAgent, isRegularFile, launchCommand, type DetectionHost } from './detect.ts'
import { createPrintProvider } from './print-provider.ts'
import type { ExternalAgentId, ExternalAgentList, ExternalAgentStatus } from './types.ts'

export type { ExternalAgentId, ExternalAgentList, ExternalAgentStatus } from './types.ts'

/** Settings namespace the card edits. */
export const SETTINGS_NAMESPACE = 'external-agents'

/** One flat settings section: `<id>_enabled`, `<id>_access`, `<id>_model`, and `<id>_note` per agent. */
export type ExternalAgentSettings = Record<string, boolean | string | undefined>

/** `restricted` declines the agent's permission requests or keeps it planning; `allow` lets it edit. */
export type ExternalAgentAccess = 'restricted' | 'allow'

/** What one agent runs with. */
interface Desired {
  readonly access: ExternalAgentAccess
  readonly model: string
  readonly path: string
}

const settingsSchema: z<ExternalAgentSettings> = z.object(Object.fromEntries(EXTERNAL_AGENTS.flatMap(entry => [
  [`${entry.id}_enabled`, z.boolean().default(false)],
  [`${entry.id}_access`, z.union(['restricted', 'allow'] as const).default('restricted')],
  [`${entry.id}_model`, z.string().default('')],
  [`${entry.id}_note`, z.string().default('')],
]))) as z<ExternalAgentSettings>

/** Host service behind the `externalAgents` Remote and the registrations of the enabled agents. */
export class ExternalAgentsGateway extends TypertRemoteService {
  static inject = ['subagents', 'subprocess', 'systemPrompt', 'sessionProjections', 'tools']

  private settings: () => ExternalAgentSettings = () => ({})
  private readonly mounted = new Map<ExternalAgentId, { key: string; dispose: () => Promise<void> }>()
  private readonly errors = new Map<ExternalAgentId, string>()
  private queue: Promise<void> = Promise.resolve()
  private readonly host: DetectionHost = {
    env: process.env, home: homedir(), platform: process.platform, isFile: isRegularFile,
  }

  constructor(ctx: Context) {
    super(ctx, 'externalAgents')
    ctx.systemPrompt.section({
      name: 'external-agents',
      order: ctx.systemPrompt.getSectionOrder('TOOL_EXTERNAL_AGENTS'),
      text: () => this.guidance(),
    })
    ctx.inject(['settings'], (settingsCtx) => {
      settingsCtx.settings.installSection(ctx, SETTINGS_NAMESPACE, settingsSchema, {}, {
        setSource: (current) => { this.settings = current },
        onChange: () => { this.schedule() },
      })
    })
  }

  /**
   * What this computer has of each supported agent.
   * @returns the agents in catalog order.
   */
  @Remote('list')
  async list(): Promise<ExternalAgentList> {
    this.schedule()
    await this.queue
    return { agents: EXTERNAL_AGENTS.map(entry => this.status(entry)) }
  }

  private status(entry: ExternalAgentEntry): ExternalAgentStatus {
    const found = detectAgent(entry, this.host)
    return {
      id: entry.id,
      label: entry.label,
      installed: found.installed,
      path: found.path,
      signedIn: found.signedIn,
      installCommand: entry.installCommand,
      loginCommand: entry.loginCommand,
      supportsModel: entry.supportsModel,
      toolName: externalToolName(entry.id),
      active: this.mounted.has(entry.id),
      error: this.errors.get(entry.id) ?? '',
    }
  }

  /** Lines that tell the model when to use each active agent. */
  private guidance(): string {
    if (this.mounted.size === 0) return ''
    const settings = this.settings()
    const lines = EXTERNAL_AGENTS.filter(entry => this.mounted.has(entry.id)).map((entry) => {
      const note = String(settings[`${entry.id}_note`] ?? '').trim()
      return `- ${externalToolName(entry.id)}: ${entry.label}${note === '' ? '' : `. ${note}`}`
    })
    return [
      'External coding agents you can delegate to. Each is a separate product with its own model and tools, starts with only your prompt, and works in this workspace. Use one when the user asks for it, or when its note fits the task.',
      ...lines,
    ].join('\n')
  }

  /** Apply the current settings after any change already being applied. */
  private schedule(): void {
    this.queue = this.queue.then(() => this.reconcile())
  }

  private async reconcile(): Promise<void> {
    const settings = this.settings()
    for (const entry of EXTERNAL_AGENTS) {
      const found = detectAgent(entry, this.host)
      const desired: Desired | undefined = settings[`${entry.id}_enabled`] === true && found.installed
        ? {
          access: settings[`${entry.id}_access`] === 'allow' ? 'allow' : 'restricted',
          model: String(settings[`${entry.id}_model`] ?? '').trim(),
          path: found.path,
        }
        : undefined
      const key = desired === undefined ? '' : JSON.stringify(desired)
      const current = this.mounted.get(entry.id)
      if (current !== undefined && current.key === key) continue
      try {
        if (current !== undefined) {
          this.mounted.delete(entry.id)
          await current.dispose()
        }
        this.errors.delete(entry.id)
        if (desired !== undefined) this.mounted.set(entry.id, { key, dispose: await this.mount(entry, desired) })
      } catch (error: unknown) {
        // One agent failing must not stop the others; the card shows why.
        this.errors.set(entry.id, error instanceof Error ? error.message : String(error))
        this.ctx.logger.warn(`external-agents: ${entry.id} could not be enabled: %o`, error)
      }
    }
  }

  /** Register one agent's provider and tool; the returned function removes both. */
  private async mount(entry: ExternalAgentEntry, desired: Desired): Promise<() => Promise<void>> {
    const providerName = `external-${entry.id}`
    const model = desired.model === '' ? {} : { model: desired.model }
    const allow = desired.access === 'allow'
    const provider = await this.mountProvider(entry, desired, providerName, model, allow)
    const tool = this.ctx.plugin(toolSubagent as never, {
      provider: providerName,
      toolName: externalToolName(entry.id),
      backgroundMode: 'one-shot',
      maxDepth: 'provider-managed',
    } as never)
    await tool
    return async () => {
      await tool.dispose()
      await provider()
    }
  }

  private async mountProvider(
    entry: ExternalAgentEntry,
    desired: Desired,
    providerName: string,
    model: { model?: string },
    allow: boolean,
  ): Promise<() => Promise<void>> {
    if (entry.kind === 'print') {
      const flags = ['--mode', allow ? 'accept-edits' : 'plan', ...desired.model === '' ? [] : ['--model', desired.model]]
      const unregister = this.ctx.subagents.registerProvider(
        createPrintProvider(this.ctx, { providerName, executable: desired.path, args: flags }),
      )
      return () => {
        unregister()
        return Promise.resolve()
      }
    }
    // Loaded only when enabled: each provider brings its product's own SDK, and runs the user's installed program.
    const plugin = entry.kind === 'claude-code'
      ? await import('@eddym06/traceagent-subagent-claude-code')
      : entry.kind === 'codex'
        ? await import('@eddym06/traceagent-subagent-codex')
        : await import('@eddym06/traceagent-subagent-acp')
    const config = entry.kind === 'claude-code'
      ? { providerName, ...model, executable: desired.path, permissionMode: allow ? 'acceptEdits' : 'dontAsk' }
      : entry.kind === 'codex'
        ? { providerName, ...model, executable: desired.path, permissionMode: allow ? 'approve-for-me' : 'never' }
        : {
          providerName,
          ...launchCommand(desired.path, entry.args, process.env['ComSpec'] ?? 'cmd.exe'),
          permission: allow ? 'allow' : 'reject',
        }
    const fiber = this.ctx.plugin(plugin as never, config as never)
    await fiber
    return async () => { await fiber.dispose() }
  }
}

export default ExternalAgentsGateway
