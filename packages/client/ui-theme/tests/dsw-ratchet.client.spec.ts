/**
 * Ratchet gate for Phase 3 (`--dsw-*` -> `--ta-*` migration): counts every
 * `var(--dsw-` usage under client package `src` directories (outside the
 * compatibility token sheets) and fails if the count exceeds `docs/design/dsw-baseline.json`.
 */
import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

interface DswBaseline {
  readonly scope: string
  readonly excludedFiles: readonly string[]
  readonly maxVarDswUsages: number
}

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url))

function countVarDswUsages(baseline: DswBaseline): number {
  const excluded = new Set(baseline.excludedFiles)
  const files = globSync(baseline.scope, { cwd: repoRoot })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => !excluded.has(file))
  let total = 0
  for (const rel of files) {
    const content = readFileSync(resolve(repoRoot, rel), 'utf8')
    total += content.match(/var\(\s*--dsw-/g)?.length ?? 0
  }
  return total
}

describe('Phase 3 --dsw-* ratchet', () => {
  it('never exceeds the recorded var(--dsw- baseline in docs/design/dsw-baseline.json', () => {
    const baseline = JSON.parse(
      readFileSync(resolve(repoRoot, 'docs/design/dsw-baseline.json'), 'utf8'),
    ) as DswBaseline
    const current = countVarDswUsages(baseline)
    expect(current).toBeLessThanOrEqual(baseline.maxVarDswUsages)
  })
})
