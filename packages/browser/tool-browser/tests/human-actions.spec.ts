import { describe, expect, it } from 'vitest'
import { formatHumanActions, groupHumanActions, type HumanAction } from '../src/human-actions.ts'

const click = (detail = 'You clicked at 10, 20', url = 'https://example.com/a'): HumanAction => ({ kind: 'click', detail, url })
const typed = (chars: number, url = 'https://example.com/a'): HumanAction => ({ kind: 'type', detail: `You typed ${String(chars)} characters`, chars, url })
const pressed = (key: string, url = 'https://example.com/a'): HumanAction => ({ kind: 'press', detail: `You pressed ${key}`, key, url })
const scrolled = (url = 'https://example.com/a'): HumanAction => ({ kind: 'scroll', detail: 'You scrolled', url })

describe('formatHumanActions', () => {
  it('says nothing when the user did nothing', () => {
    expect(formatHumanActions([])).toBe('')
  })

  it('names one action, the page it landed on, and the stale observation', () => {
    const text = formatHumanActions([click()])
    expect(text).toContain('The user used the browser while you were away:')
    expect(text).toContain('- clicked at 10, 20')
    expect(text).toContain('They left the page at https://example.com/a.')
    expect(text).toContain('Read it again before acting on what you saw earlier.')
  })

  it('merges consecutive interactions of one kind', () => {
    const text = formatHumanActions([typed(3), typed(4), typed(5)])
    expect(text).toContain('- typed 12 characters')
    expect(text).not.toContain('You typed')
  })

  it('counts repeated clicks at one point and keeps each key pressed', () => {
    expect(formatHumanActions([click(), click()])).toContain('- clicked 2 times at 10, 20')
    expect(formatHumanActions([pressed('Enter'), pressed('Tab')])).toContain('- pressed Enter, Tab')
    expect(formatHumanActions([scrolled(), scrolled()])).toContain('- scrolled 2 times')
  })

  it('does not merge across a navigation', () => {
    const text = formatHumanActions([typed(2, 'https://example.com/a'), typed(3, 'https://example.com/b')])
    expect(text).toContain('- typed 2 characters')
    expect(text).toContain('- typed 3 characters')
  })

  it('names the runs it left out, keeping the newest', () => {
    const actions = [click('You clicked at 1, 1'), typed(1), pressed('a'), scrolled(), typed(2), pressed('b')]
    const text = formatHumanActions(actions)
    expect(text).toContain('- 1 earlier interaction(s)')
    expect(text).toContain('- pressed b')
  })

  it('keeps the recording order while grouping', () => {
    expect(groupHumanActions([click(), typed(2)]).map(run => run.kind)).toEqual(['click', 'type'])
  })
})
