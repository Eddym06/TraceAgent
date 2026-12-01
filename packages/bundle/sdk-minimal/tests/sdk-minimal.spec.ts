/** The standalone SDK-minimal bundle's complete declared Cordis tree. */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { entryListSchema } from '@eddym06/cordis-plugin-include'

function packageName(specifier: string): string {
  return specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]!
}

describe('traceagent-sdk-minimal bundle', () => {
  it('declares one standalone allowlisted tree with every row dependency', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      dsh?: { bundle?: { patch?: string } }
    }
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    const patches = yaml.load(
      readFileSync(resolve(root, manifest.dsh!.bundle!.patch!), 'utf8'),
      { schema: entryListSchema },
    ) as Array<{ insert?: Array<{ id?: string; inject?: string[]; name?: string; config?: Record<string, unknown>; disabled?: unknown }> }>
    expect(patches).toHaveLength(1)
    const rows = patches[0]?.insert ?? []
    expect(rows.map(row => [row.id, row.name])).toEqual([
      ['sdk-app-startup', '@eddym06/traceagent-sdk-app'],
      ['sdk-jsonrpc-server', '@eddym06/traceagent-sdk-jsonrpc-server'],
      ['deepseek-llm-api-extensions', '@eddym06/traceagent-deepseek-llm-api-extensions'],
      ['session-log-deepseek', '@eddym06/traceagent-session-log-deepseek'],
      ['plugin-package-inventory-deepseek', '@eddym06/traceagent-plugin-package-inventory-deepseek'],
      ['llm-deepseek', '@eddym06/traceagent-llm-deepseek'],
      ['sandbox', '@eddym06/traceagent-sandbox-local'],
      ['session-projection', '@eddym06/traceagent-session-projection'],
      ['sandbox-policy', '@eddym06/traceagent-sandbox-policy'],
      ['subprocess', '@eddym06/traceagent-subprocess-local'],
      ['pty', '@eddym06/traceagent-terminal'],
      ['terminal-bash', '@eddym06/traceagent-terminal-bash'],
      ['terminal-pwsh', '@eddym06/traceagent-terminal-bash'],
      ['timer', '@eddym06/cordis-plugin-timer'],
      ['llm', '@eddym06/traceagent-llm'],
      ['session', '@eddym06/traceagent-session'],
      ['session-title', '@eddym06/traceagent-session-title'],
      ['system-prompt', '@eddym06/traceagent-system-prompt'],
      ['tools', '@eddym06/traceagent-tools'],
      ['agent', '@eddym06/traceagent-agent'],
      ['llm-retry', '@eddym06/traceagent-llm-retry'],
      ['jobs', '@eddym06/traceagent-jobs-local'],
      ['invariants', '@eddym06/traceagent-invariants'],
      ['session-invariant', '@eddym06/traceagent-session/invariant'],
      ['agent-invariant', '@eddym06/traceagent-agent/invariant'],
      ['scope-invariant', '@eddym06/traceagent-scope/invariant'],
      ['agent-loop-invariant', '@eddym06/traceagent-agent-loop/invariant'],
      ['agent-loop', '@eddym06/traceagent-agent-loop'],
      ['persistent-bash', '@eddym06/traceagent-tool-bash-persistent'],
      ['persistent-pwsh', '@eddym06/traceagent-tool-pwsh-persistent'],
      ['sessions', '@eddym06/traceagent-session-persistence-jsonl'],
    ])
    expect(rows.find(row => row.id === 'sdk-app-startup')?.config).toEqual({ profile: 'sdk-minimal' })
    expect(rows.find(row => row.id === 'sdk-jsonrpc-server')).toMatchObject({
      inject: ['sdkAppStartup', 'loader'],
      config: { maxTokensAsSuccess: false },
    })
    expect(rows.find(row => row.id === 'llm-deepseek')?.config).toEqual({
      apiKeyEnv: 'DEEPSEEK_API_KEY',
      defaultContextWindow: { __jsExpr: 'Number(process.env.DSH_CONTEXT_WINDOW ?? 1000000)' },
      streamIdleTimeoutMs: 172800000,
    })
    expect(rows.find(row => row.id === 'system-prompt')?.config).toEqual({
      includeHarnessIdentity: false,
      includeRuntimeContext: false,
      personaPrefix: { __jsExpr: "process.env.DSH_SYSTEM_PROMPT ?? 'You are a helpful software engineer assistant.'" },
    })
    expect(rows.find(row => row.id === 'agent-loop')?.config).toEqual({ agents: [] })
    expect(rows.find(row => row.id === 'terminal-bash')).toMatchObject({
      disabled: { __jsExpr: "process.platform === 'win32'" },
    })
    expect(rows.find(row => row.id === 'terminal-pwsh')).toMatchObject({
      disabled: { __jsExpr: "process.platform !== 'win32'" },
      config: { shellDialect: 'pwsh', timeoutMs: 300000 },
    })
    expect(Object.keys(manifest.dependencies ?? {}).sort()).toEqual(
      [...new Set(rows.map(row => row.name).filter((name): name is string => name !== undefined).map(packageName))].sort(),
    )
  })
})
