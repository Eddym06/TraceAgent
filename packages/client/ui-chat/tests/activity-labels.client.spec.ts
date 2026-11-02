import { describe, expect, it } from 'vitest'
import { activityItemFromNode, type ActivityNodeLike } from '../src/client/chat/activity-groups.ts'
import { liveKindOf, liveText } from '../src/client/chat/activity-labels.ts'
import { en } from '../src/client/locale.ts'

const t = ((key: keyof typeof en) => en[key]) as never

let counter = 0
function running(name: string, args: Record<string, unknown>) {
  counter += 1
  const node: ActivityNodeLike = {
    key: `tool:${counter}`,
    kind: 'tool-call',
    anchorSeq: counter,
    data: { root: { callId: `c${counter}`, name, argsRaw: JSON.stringify(args) } },
  }
  return activityItemFromNode(node)
}

describe('live pill labels', () => {
  it.each([
    'pnpm test', 'npm run test -- --watch=false', 'pnpm exec vitest run packages/a', 'cargo test -p core',
    'go test ./...', 'pytest -q', 'yarn t',
  ])('names a terminal command that runs tests: %s', (command) => {
    const item = running('bash', { command })
    expect(liveKindOf(item)).toBe('test')
    expect(liveText(t, item)).toBe(`${en['activity.live.test']}…`)
  })

  it('names any other terminal command as the terminal and keeps its target', () => {
    const item = running('bash', { command: 'git status' })
    expect(liveKindOf(item)).toBe('command')
    expect(liveText(t, item)).toBe('Terminal git status…')
  })

  it('names writing, reading and the moment before any action', () => {
    expect(liveText(t, running('write', { path: 'a.ts' }))).toContain('Writing')
    expect(liveText(t, running('read', { path: 'a.ts' }))).toContain('Reading')
    expect(liveKindOf(undefined)).toBe('reasoning')
    expect(liveText(t, undefined)).toBe('Thinking…')
  })
})
