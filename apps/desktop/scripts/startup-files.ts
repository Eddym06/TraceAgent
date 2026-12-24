/** Record which runtime files a Host launch and the first page read. */

import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { STARTUP_FILES } from '../src/startup-files.ts'
import type { DesktopRuntimeDescriptor } from '../src/runtime-tree.ts'
import { smokeDesktopRuntime } from './smoke-runtime.ts'

const FRONTEND = 'node_modules/@eddym06/traceagent-web-frontend/dist'

/**
 * Turn the paths one Host launch opened into the list Desktop reads ahead. Adds what a
 * JavaScript recorder cannot see: package manifests read during resolution, libraries
 * loaded by a native addon from its own directory, and the assets the first page names.
 * @param root - Materialized runtime directory.
 * @param opened - Absolute paths the Host opened.
 * @returns Sorted slash-separated paths relative to the runtime.
 */
export function startupFileList(root: string, opened: readonly string[]): string[] {
  const base = realpathSync.native(root)
  const files = new Set<string>()
  const add = (path: string): void => { files.add(relative(base, path).split(sep).join('/')) }
  for (const candidate of opened) {
    if (!existsSync(candidate)) continue
    // Native addons are opened through `\\?\` paths, which only the native resolver accepts.
    const path = realpathSync.native(candidate)
    if (!path.startsWith(base + sep)) continue
    add(path)
    for (let directory = dirname(path); directory.startsWith(base); directory = dirname(directory)) {
      const manifest = join(directory, 'package.json')
      if (existsSync(manifest)) add(manifest)
    }
    if (path.endsWith('.node')) {
      for (const name of readdirSync(dirname(path))) if (/\.(?:dll|node)$/u.test(name)) add(join(dirname(path), name))
    }
  }
  const page = join(base, FRONTEND, 'index.html')
  if (existsSync(page)) {
    add(page)
    for (const [, asset] of readFileSync(page, 'utf8').matchAll(/(?:src|href)="\.?\/?([^":?#]+)"/gu)) {
      const path = join(base, FRONTEND, asset ?? '')
      if (existsSync(path)) add(path)
    }
  }
  return [...files].sort()
}

/**
 * Launch the runtime once under the recorder and store its file list in the runtime.
 * The caller must write the runtime descriptor again afterwards.
 * @param root - Materialized runtime directory.
 * @param node - Prepared target Node executable.
 * @param runtime - Descriptor of the runtime as launched.
 */
export async function writeStartupFiles(root: string, node: string, runtime: DesktopRuntimeDescriptor): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), 'ta-desktop-startup-files-'))
  const output = join(directory, 'opened.json')
  try {
    await smokeDesktopRuntime(root, node, runtime, {
      nodeArguments: ['--import', pathToFileURL(join(import.meta.dirname, 'record-startup-files.mjs')).href],
      environment: { TA_STARTUP_FILES_OUT: output },
    })
    const files = startupFileList(root, JSON.parse(readFileSync(output, 'utf8')) as string[])
    writeFileSync(join(root, STARTUP_FILES), `${JSON.stringify(files, undefined, 1)}\n`)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}
