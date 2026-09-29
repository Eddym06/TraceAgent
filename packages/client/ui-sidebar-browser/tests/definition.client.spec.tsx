// @vitest-environment jsdom
/** Stage one, as the registry sees it: a page type that claims no address and offers one guide entry. */
import { afterEach, describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { cleanup, render } from '@testing-library/react'
import { Context } from '@eddym06/cordis'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { SidebarRightTabRegistry } from '@eddym06/traceagent-client-ui-sidebar-right/src/client/tab-registry.ts'
import { BROWSER_ID, BROWSER_KIND, browserDefinition } from '../src/client/definition.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

describe('browserDefinition', () => {
  it('registers under its kind and id, claims no address, and offers one guide entry that opens the kind', () => {
    const registry = new SidebarRightTabRegistry(new Context())
    registry.register(browserDefinition(makeTranslate(zh)))
    expect(registry.get(BROWSER_KIND)?.id).toBe(BROWSER_ID)
    expect(registry.candidates('dsh-resource://file/session/s-1/a.ts')).toEqual([])
    const [entry, ...rest] = registry.guide()
    expect(rest).toEqual([])
    expect(entry?.order).toBe(20)
    expect(entry?.kind).toBe(BROWSER_KIND)
    expect(entry?.title()).toBe(zh['guide.title'])
    expect(entry?.description?.()).toBe(zh['guide.description'])
    if (entry?.icon === undefined) throw new Error('expected the guide icon')
    const { container } = render(createElement(entry.icon, { size: 20, className: 'glyph' }))
    expect(container.querySelector('svg')?.getAttribute('width')).toBe('20')
  })
})
