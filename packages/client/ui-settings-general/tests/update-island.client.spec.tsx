// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { UpdateIsland } from '../src/client/UpdateIsland.tsx'
import { en, type SettingsKey } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const t = (key: SettingsKey): string => en[key]

function serveNotes(media?: object | null): void {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    pendingReleaseNotes: {
      file: 'UPDATEv1.10.0.md',
      version: '1.10.0',
      markdown: '## Highlights\n- Audio engine',
      ...(media === undefined ? {} : { media }),
    },
  }), { status: 200 })))
}

describe('UpdateIsland media showcase', () => {
  it('renders the default visual-only Cristal image', async () => {
    serveNotes()
    render(<UpdateIsland t={t} />)
    const img = await screen.findByAltText(en['updater.island.mediaAlt'])
    expect(img.getAttribute('src')).toBe('/release-media/traceagent-update-visual.jpg')
  })

  it('renders a video payload with mute and play controls', async () => {
    serveNotes({
      type: 'video',
      src: '/release-media/traceagent-v1.10.0-glass.webm',
      fallbackSrc: '/release-media/traceagent-v1.10.0-glass.mp4',
      poster: '/release-media/traceagent-v1.10.0-glass-poster.jpg',
    })
    render(<UpdateIsland t={t} />)
    const media = await screen.findByTestId('update-island-media')
    const sources = Array.from(media.querySelectorAll('source')).map(el => el.getAttribute('src'))
    expect(sources).toEqual([
      '/release-media/traceagent-v1.10.0-glass.webm',
      '/release-media/traceagent-v1.10.0-glass.mp4',
    ])
    const muteBtn = screen.getByRole('button', { name: en['updater.island.unmute'] })
    fireEvent.click(muteBtn)
    expect(screen.getByRole('button', { name: en['updater.island.mute'] })).toBeTruthy()
  })

  it('renders a custom image or gif payload cleanly', async () => {
    serveNotes({ type: 'gif', src: '/release-media/demo.gif', alt: 'Demo gif' })
    render(<UpdateIsland t={t} />)
    expect(await screen.findByAltText('Demo gif')).toBeTruthy()
  })

  it('collapses to text-only when media fails to load', async () => {
    serveNotes({ type: 'image', src: '/release-media/missing.png', alt: 'Missing' })
    render(<UpdateIsland t={t} />)
    const img = await screen.findByAltText('Missing')
    fireEvent.error(img)
    expect(screen.queryByTestId('update-island-media')).toBeNull()
    expect(screen.getByTestId('update-island').getAttribute('data-has-media')).toBe('false')
  })
})
