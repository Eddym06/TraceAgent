#!/usr/bin/env node
/**
 * Command-line entry for TraceAgent.
 * @module @eddym06/traceagent/bin
 */

/* v8 ignore file -- built-bin acceptance exercises this self-executing dispatch. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseTraceAgentArgs } from './args.ts'
import { assertSupportedNodeVersion } from './node-version.ts'

// Both the source tree (apps/cli/src) and the bundled bin (apps/cli/lib) sit
// one directory under apps/cli, so the checked-in manifest resolves with the
// same relative hop from either artifact.
function readManifest(): { version: string; requiredNode: string } {
  const manifest = JSON.parse(
    readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
  ) as { version?: unknown; engines?: { node?: unknown } }
  const requiredNode = manifest.engines?.node
  if (typeof requiredNode !== 'string') {
    throw new Error('traceagent: package.json declares no engines.node, so the Node.js floor cannot be checked')
  }
  return {
    version: typeof manifest.version === 'string' ? manifest.version : '0.0.0',
    requiredNode,
  }
}

/**
 * Run the public TraceAgent command-line interface.
 * @returns a promise that settles when the selected command mode finishes.
 */
export async function runCli(): Promise<void> {
  const invocation = parseTraceAgentArgs(process.argv.slice(2), readManifest().version)

  switch (invocation.mode) {
    case 'profile': {
      const { runProfile } = await import('./profile-boot.ts')
      const { ensureStartupAutoUpdate, loadLayeredEnv } = await import('@eddym06/traceagent-app-boot')
      const environment = loadLayeredEnv('traceagent')
      if (process.env.TA_SNAPSHOT !== 'replay') {
        await ensureStartupAutoUpdate({
          log: (message) => { console.error(message) },
        })
      }
      await runProfile({
        environment,
        profile: invocation.profile,
        fromDefaultProfile: invocation.fromDefaultProfile,
        patchFiles: invocation.patches,
        args: invocation.args,
      })
      break
    }
    case 'plugin': {
      const { runPlugin } = await import('./plugin.ts')
      process.exit(runPlugin(invocation.profile, invocation.args))
      break
    }
    case 'dev': {
      const { ensureStartupAutoUpdate } = await import('@eddym06/traceagent-app-boot')
      await ensureStartupAutoUpdate({ log: (message) => { console.error(message) } })
      const { runDev } = await import('./dev.ts')
      process.exit(await runDev(invocation.args))
      break
    }
    case 'dump-config': {
      const { runDumpConfig } = await import('./dump-config.ts')
      runDumpConfig(
        invocation.profile,
        invocation.defaultOnly,
        invocation.patches,
        invocation.fromDefaultProfile,
      )
      break
    }
    default:
      invocation satisfies never
      throw new Error(`traceagent: unhandled invocation mode ${JSON.stringify(invocation)}`)
  }
}

// The floor is checked before the dispatch guard below: under the versions that
// lack `import.meta.main` that guard never runs, so without this the process
// would exit 0 with no diagnostic at all.
assertSupportedNodeVersion({ detected: process.versions.node, required: readManifest().requiredNode })

if (import.meta.main) {
  await runCli()
}
