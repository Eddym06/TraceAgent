import { describe, expect, it } from 'vitest'
import type { ActivityItem } from '../src/client/chat/activity-groups.ts'
import { assessVerification, summarizeVerification } from '../src/client/chat/verification.ts'

function item(kind: ActivityItem['kind'], status: ActivityItem['status'], target?: string): ActivityItem {
  return { key: `${kind}:${target ?? ''}:${status}`, kind, status, linesAdded: 0, linesRemoved: 0, ...(target === undefined ? {} : { target }) }
}

describe('summarizeVerification', () => {
  it('says nothing for a Turn that changed no file and ran no check', () => {
    expect(summarizeVerification([item('read', 'ok', 'a.ts'), item('search', 'ok', 'foo')])).toBe('none')
  })

  it('marks a Turn that edited files without a finished check as unverified', () => {
    expect(summarizeVerification([item('edit', 'ok', 'a.ts')])).toBe('unverified')
    expect(summarizeVerification([item('create', 'ok', 'b.ts'), item('command', 'ok', 'ls -la')])).toBe('unverified')
  })

  it('does not count a check that is still running or waiting for approval', () => {
    expect(summarizeVerification([item('edit', 'ok', 'a.ts'), item('command', 'running', 'pnpm test')])).toBe('unverified')
    expect(summarizeVerification([item('edit', 'ok', 'a.ts'), item('command', 'pending', 'pnpm test')])).toBe('unverified')
  })

  it('reports passed or failed from the last finished check', () => {
    expect(summarizeVerification([item('edit', 'ok', 'a.ts'), item('command', 'ok', 'pnpm run test')])).toBe('passed')
    expect(summarizeVerification([item('edit', 'ok', 'a.ts'), item('command', 'error', 'vitest run')])).toBe('failed')
    expect(summarizeVerification([
      item('command', 'error', 'pnpm run typecheck'), item('edit', 'ok', 'a.ts'), item('command', 'ok', 'tsc -b'),
    ])).toBe('passed')
  })

  it('recognizes lint and build commands as checks and ignores unrelated ones', () => {
    for (const line of ['npm run lint', 'pnpm build', 'cargo test', 'go vet ./...', 'ruff check .', 'npx eslint .']) {
      expect(summarizeVerification([item('command', 'ok', line)]), line).toBe('passed')
    }
    expect(summarizeVerification([item('command', 'ok', 'git status'), item('command', 'ok', 'cat testing.md')])).toBe('none')
  })

  it('tracks per-category failures accurately and invalidates earlier checks after edits', () => {
    const failedTypecheckThenLintPass = assessVerification([
      item('edit', 'ok', 'a.ts'),
      item('command', 'error', 'pnpm run typecheck'),
      item('command', 'ok', 'pnpm run lint'),
    ])
    expect(failedTypecheckThenLintPass).toEqual({
      state: 'failed',
      source: 'inferred',
      categories: { typecheck: false, lint: true },
      commandCount: 2,
      invalidatedBySubsequentEdit: false,
    })

    const invalidatedByEdit = assessVerification([
      item('command', 'ok', 'pnpm test'),
      item('edit', 'ok', 'a.ts'),
    ])
    expect(invalidatedByEdit).toEqual({
      state: 'unverified',
      source: 'inferred',
      categories: {},
      commandCount: 1,
      invalidatedBySubsequentEdit: true,
    })
  })
})
