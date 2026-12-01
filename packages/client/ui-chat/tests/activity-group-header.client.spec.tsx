// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/en.ts'
import { ActivityGroupHeader } from '../src/client/chat/ActivityGroupHeader.tsx'
import type { ActivityNodeLike } from '../src/client/chat/activity-groups.ts'
import { en } from '../src/client/locale.ts'

const t = makeTranslate(en, commonEn)

afterEach(cleanup)

function storeOf(nodes: readonly ActivityNodeLike[]) {
  const byKey = new Map(nodes.map(node => [node.key, node]))
  return {
    get: (key: string) => byKey.get(key),
    source: () => ({ subscribe: () => () => {} }),
  } as never
}

function tool(key: string, extra: Record<string, unknown>): ActivityNodeLike {
  return {
    key,
    kind: 'tool-call',
    anchorSeq: 1,
    data: {
      root: {
        callId: key, call: { name: 'bash', argsRaw: JSON.stringify({ command: 'node -v' }) },
        kind: 'tool-result', isError: false, time: 5_000, callTime: 4_000, ...extra,
      },
    },
  }
}

function speech(key: string, blocks: unknown[]): ActivityNodeLike {
  return { key, kind: 'assistant-step', anchorSeq: 1, data: { blocks, status: 'ok' } }
}

function renderHeader(nodes: ActivityNodeLike[], props: Record<string, unknown> = {}) {
  return render(
    <ActivityGroupHeader keys={nodes.map(node => node.key)} nodeStore={storeOf(nodes)} open={false} onToggle={() => {}} t={t} {...props} />,
  )
}

describe('ActivityGroupHeader', () => {
  it('says what went wrong on a failed step, one line under its row', () => {
    const view = renderHeader([tool('a', { isError: true, content: [{ kind: 'text', text: '\n bash: node: command not found\nmore detail' }] })])
    const failure = view.container.querySelector('p')!
    expect(failure.textContent).toBe('bash: node: command not found')
    expect(failure.getAttribute('title')).toBe('bash: node: command not found')
    expect(view.container.firstElementChild?.getAttribute('data-status')).toBe('error')
  })

  it('draws no failure line when the step failed without any output text', () => {
    const view = renderHeader([tool('a', { isError: true, content: [{ kind: 'image' }, { kind: 'text', text: '   ' }] })])
    expect(view.container.querySelector('p')).toBeNull()
  })

  it('shows the wall time of every step, in milliseconds below a second', () => {
    const slow = renderHeader([tool('a', { time: 6_500, callTime: 4_000 })])
    expect(slow.container.querySelector('[data-activity-duration]')?.textContent).toBe('2.5s')
    slow.unmount()
    const quick = renderHeader([tool('b', { time: 4_400, callTime: 4_000 })])
    const time = quick.container.querySelector('[data-activity-duration]')!
    expect(time.getAttribute('data-activity-duration')).toBe('400')
    expect(time.textContent).toBe('400ms')
    quick.unmount()
    const instant = renderHeader([tool('c', { time: 4_000, callTime: 4_000 })])
    expect(instant.container.querySelector('[data-activity-duration]')?.textContent).toBe('0ms')
  })

  it('renders what the agent said as a plain message row, without an action title', () => {
    const view = renderHeader([speech('s', [{ kind: 'text', text: 'Voy a leer el README.' }])])
    expect(view.container.firstElementChild?.getAttribute('data-narration')).toBe('true')
    expect(view.container.textContent).toContain('Voy a leer el README.')
    expect(view.container.querySelector('button')!.textContent).not.toContain('Thinking')
  })

  it('keeps a thought as a dimmed line, and a step with several thoughts as a count', () => {
    const thought = renderHeader([speech('r', [{ kind: 'reasoning', text: 'Pienso en el plan.' }])])
    expect(thought.container.firstElementChild?.hasAttribute('data-narration')).toBe(false)
    expect(thought.container.textContent).toContain('Pienso en el plan.')
    thought.unmount()
    const several = renderHeader([
      speech('r1', [{ kind: 'reasoning', text: 'Uno.' }]),
      speech('r2', [{ kind: 'reasoning', text: 'Dos.' }]),
    ])
    expect(several.container.textContent).not.toContain('Uno.')
  })

  it('hides reasoning rows and fades older rows while the Turn runs', () => {
    const hidden = renderHeader([speech('r', [{ kind: 'reasoning', text: 'x' }])], { live: true })
    expect(hidden.container.firstChild).toBeNull()
    hidden.unmount()
    const old = renderHeader([tool('a', {})], { live: true, recency: 9 })
    expect(old.container.firstElementChild?.getAttribute('data-recency')).toBe('5')
    expect(old.container.firstElementChild?.getAttribute('data-live')).toBe('true')
  })

  it('toggles from its button and reports the open state', () => {
    const onToggle = vi.fn()
    const view = renderHeader([tool('a', {})], { open: true, onToggle })
    const button = view.container.querySelector('button')!
    expect(button.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(button)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('lists changed files as chips and their line delta for an edit', () => {
    const edit: ActivityNodeLike = {
      key: 'e', kind: 'tool-call', anchorSeq: 1,
      data: { root: { callId: 'e', call: { name: 'edit', argsRaw: JSON.stringify({ path: 'src/a.ts' }) }, kind: 'tool-result', isError: false, meta: { fileDeltas: [{ linesAdded: 3, linesRemoved: 1 }] } } },
    }
    const view = renderHeader([edit])
    expect(view.container.textContent).toContain('a.ts')
    expect(view.container.textContent).toContain('+3')
    expect(view.container.textContent).toContain('−1')
  })
})
