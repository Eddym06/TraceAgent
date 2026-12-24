/**
 * Default local language servers for `ctx.lsp`.
 *
 * TraceAgent ships one TypeScript language server and adds the common local
 * servers it finds on `PATH`. Every candidate is mounted as its own provider, so
 * one missing executable or one extension already served by the deployment
 * removes that server and leaves the rest working. Nothing is spawned until a
 * tool query reaches a file whose extension that server handles.
 * @module @eddym06/traceagent-lsp-defaults
 */

import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import type { Context } from '@eddym06/cordis'
import * as LspStdio from '@eddym06/traceagent-lsp-stdio'
import type { LspLocalServerConfig } from '@eddym06/traceagent-lsp-stdio'
import type {} from '@eddym06/traceagent-subprocess'

/** Cordis plugin name for loader diagnostics. */
export const name = 'lsp-defaults'

/** The executable lookup every candidate needs. */
export const inject = ['subprocess']

/** Optional servers registered only when their executable resolves on `PATH`. */
const OPTIONAL_SERVERS: Readonly<Record<string, LspLocalServerConfig>> = {
  python: {
    command: 'pyright-langserver',
    args: ['--stdio'],
    extensionToLanguage: { '.py': 'python', '.pyi': 'python' },
  },
  c: {
    command: 'clangd',
    extensionToLanguage: {
      '.c': 'c',
      '.h': 'c',
      '.cc': 'cpp',
      '.cpp': 'cpp',
      '.cxx': 'cpp',
      '.hpp': 'cpp',
    },
  },
}

/**
 * Resolve the TypeScript language server that ships with this package.
 *
 * The CLI entry is read from the installed package manifest instead of using a
 * `node_modules/.bin` shim, so the same absolute path works on every platform
 * and needs no `PATH` entry.
 * @param resolve - package resolver; tests replace it to exercise a missing install.
 * @returns the server config, or `undefined` when the package cannot be resolved.
 */
export function bundledTypeScriptServer(
  resolve: (specifier: string) => string = specifier => createRequire(import.meta.url).resolve(specifier),
): LspLocalServerConfig | undefined {
  try {
    const manifestPath = resolve('typescript-language-server/package.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { bin?: string | Record<string, string> }
    const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.['typescript-language-server']
    if (bin === undefined) return undefined
    const cli = join(dirname(manifestPath), bin)
    if (!existsSync(cli)) return undefined
    return {
      command: process.execPath,
      args: [cli, '--stdio'],
      extensionToLanguage: {
        '.ts': 'typescript',
        '.tsx': 'typescriptreact',
        '.mts': 'typescript',
        '.cts': 'typescript',
        '.js': 'javascript',
        '.jsx': 'javascriptreact',
        '.mjs': 'javascript',
        '.cjs': 'javascript',
      },
    }
  } catch {
    // The package is absent from this installation; the other candidates still apply.
    return undefined
  }
}

/**
 * Build the server table this installation can actually run.
 * @param bundled - the packaged TypeScript server, when its install resolves.
 * @param resolves - whether one command resolves to an executable.
 * @returns provider id → server config for every available candidate.
 */
export async function resolveServers(
  bundled: LspLocalServerConfig | undefined,
  resolves: (command: string) => Promise<boolean>,
): Promise<Record<string, LspLocalServerConfig>> {
  const servers: Record<string, LspLocalServerConfig> = {}
  if (bundled !== undefined) servers.typescript = bundled
  const optional = Object.entries(OPTIONAL_SERVERS)
  const available = await Promise.all(optional.map(([, server]) => resolves(server.command)))
  for (const [index, [id, server]] of optional.entries()) {
    if (available[index] === true) servers[id] = server
  }
  return servers
}

/**
 * Whether one executable lookup succeeds.
 *
 * Split from {@link apply} so both outcomes are unit-pinned without depending
 * on which optional binaries the test machine has.
 * @param resolve - one executable lookup.
 * @returns true when the lookup resolves, false when it rejects.
 */
export async function commandResolves(resolve: () => Promise<unknown>): Promise<boolean> {
  try {
    await resolve()
    return true
  } catch {
    // An unresolvable command is an optional server this machine does not have.
    return false
  }
}

/**
 * Mount one independent provider per available server.
 *
 * A provider that cannot register — a missing executable, or an extension
 * another provider already handles — is reported and omitted; the remaining
 * servers keep working.
 * @param ctx - the host composition's context.
 */
export async function apply(ctx: Context): Promise<void> {
  const abort = new AbortController()
  const servers = await resolveServers(
    bundledTypeScriptServer(),
    command => commandResolves(() => ctx.subprocess.resolveExecutable(command, {}, abort.signal)),
  )
  for (const [id, server] of Object.entries(servers)) {
    try {
      await ctx.plugin(LspStdio, { servers: { [id]: server } })
    } catch (error) {
      ctx.logger.warn(`lsp-defaults: ${id} language server is unavailable: ${String(error)}`)
    }
  }
}
