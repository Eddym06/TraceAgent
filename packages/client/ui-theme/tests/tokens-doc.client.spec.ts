import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error ESM generator module with explicit .mjs entrypoint
import { generateDtcgJson } from '../../../../docs/design/scripts/export-dtcg.mjs'
// @ts-expect-error ESM generator module with explicit .mjs entrypoint
import { generateTokensDoc } from '../../../../docs/design/scripts/gen-tokens-doc.mjs'

const ROOT = resolve(import.meta.dirname, '../../../..')

interface TokenLeaf {
  readonly $type: string
  readonly $value: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function collectTokenLeaves(
  node: unknown,
  path: string[] = [],
  leaves: Array<{ path: string; token: TokenLeaf }> = [],
): Array<{ path: string; token: TokenLeaf }> {
  if (!isRecord(node)) return leaves
  if ('$value' in node && '$type' in node && typeof node.$type === 'string') {
    leaves.push({ path: path.join('.'), token: { $type: node.$type, $value: node.$value } })
    return leaves
  }
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith('$')) continue
    collectTokenLeaves(v, [...path, k], leaves)
  }
  return leaves
}

function lookupPath(root: unknown, dotted: string): unknown {
  let cur: unknown = root
  for (const seg of dotted.split('.')) {
    if (!isRecord(cur) || !(seg in cur)) return undefined
    cur = cur[seg]
  }
  return cur
}

describe('design token documentation and DTCG export', () => {
  it('keeps docs/design/TOKENS.md in sync with traceagent-tokens.css and <= 250 lines', () => {
    const tokensDocPath = resolve(ROOT, 'docs/design/TOKENS.md')
    expect(existsSync(tokensDocPath)).toBe(true)
    const onDisk = readFileSync(tokensDocPath, 'utf8')
    const generated = generateTokensDoc()
    expect(onDisk).toBe(generated)
    expect(generated.trimEnd().split('\n').length).toBeLessThanOrEqual(250)
  })

  it('exports deterministic DTCG tokens in tokens/hilo.tokens.json with valid aliases', () => {
    const dtcgPath = resolve(ROOT, 'tokens/hilo.tokens.json')
    expect(existsSync(dtcgPath)).toBe(true)
    const first = generateDtcgJson()
    const second = generateDtcgJson()
    expect(first).toBe(second)
    expect(readFileSync(dtcgPath, 'utf8')).toBe(first)

    const parsed = JSON.parse(first)
    const leaves = collectTokenLeaves(parsed)
    expect(leaves.length).toBeGreaterThan(80)
    for (const { path, token } of leaves) {
      expect(typeof token.$type, path).toBe('string')
      expect(token.$value, path).toBeDefined()
      if (typeof token.$value === 'string' && /^\{[^}]+\}$/.test(token.$value)) {
        const refTarget = token.$value.slice(1, -1)
        const resolved = lookupPath(parsed, refTarget)
        expect(isRecord(resolved) && '$value' in resolved, `${path} target`).toBe(true)
      }
    }
  })
})
