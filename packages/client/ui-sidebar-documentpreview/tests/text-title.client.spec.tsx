// @vitest-environment jsdom
/** The chip title: the file's glyph, then the name the registry captured. */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { FALLBACK_MATERIAL_MAP, primeMaterialIconMap } from '@eddym06/traceagent-client-ui-primitives'
import { TextTitle } from '../src/client/TextTitle.tsx'

afterEach(cleanup)

function props(title: string): PropsRuntime<'sidebar.right.pane.tab.title'> {
  return { useTabInfo: () => ({ tab: { title } }) } as unknown as PropsRuntime<'sidebar.right.pane.tab.title'>
}

describe('TextTitle', () => {
  it('draws the Files tree glyph before the title text, sized to the chip line', () => {
    const { container } = render(<TextTitle {...props('README.md')} />)
    const icon = container.querySelector('img[data-material-icon]')
    expect(icon?.getAttribute('width')).toBe('16')
    expect(icon?.getAttribute('aria-hidden')).toBe('true')
    expect(container.textContent).toBe('README.md')
  })

  it('picks the glyph from the title\'s extension', () => {
    primeMaterialIconMap({ ...FALLBACK_MATERIAL_MAP, fileExtensions: { md: 'markdown', html: 'html' } })
    const iconOf = (name: string) => render(<TextTitle {...props(name)} />).container.querySelector('img')?.getAttribute('data-material-icon')
    expect(iconOf('notes.md')).toBe('markdown')
    expect(iconOf('page.html')).toBe('html')
  })
})
