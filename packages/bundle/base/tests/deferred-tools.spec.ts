/**
 * Every bundle that restates the `tools` row keeps the base's deferred-tool
 * list. A patch replaces a row's whole config, so a mode bundle that sets only
 * `mode` would silently load every specialized tool up front again.
 */

import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const patchPath = (bundle: string): string =>
  fileURLToPath(new URL(`../../${bundle}/cordis.patch.yml`, import.meta.url))

/**
 * Read the `defer:` list under the `tools` row of a bundle patch.
 * @param bundle - bundle directory name under packages/bundle.
 * @returns the deferred tool names, in order.
 */
async function deferredTools(bundle: string): Promise<string[]> {
  const text = await readFile(patchPath(bundle), 'utf8')
  const row = text.split(/\n(?=\s*- id: )/u).find(block => /^\s*- id: tools\s*$/mu.test(block.split('\n').find(line => line.trim() !== '') ?? ''))
  if (row === undefined) throw new Error(`${bundle}: no tools row`)
  const lines = row.split('\n')
  const start = lines.findIndex(line => /^\s*defer:\s*$/u.test(line))
  if (start === -1) return []
  const names: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (/^\s*#/u.test(line)) continue
    const match = /^\s*- ([\w-]+)\s*$/u.exec(line)
    if (match === null) break
    names.push(match[1] as string)
  }
  return names
}

describe('deferred specialized tools', () => {
  it('defers a non-empty list in the base bundle', async () => {
    expect((await deferredTools('base')).length).toBeGreaterThan(0)
  })

  it.each(['headless', 'web-app'])('keeps the base list in the %s bundle', async (bundle) => {
    expect(await deferredTools(bundle)).toEqual(await deferredTools('base'))
  })
})
