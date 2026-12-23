import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Page } from 'playwright-core'
import { BrowserManager } from '../src/session.ts'

let site: Server
let base = ''

beforeAll(async () => {
  site = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    const pageMuted = req.url === '/page-muted' ? ' muted' : ''
    res.end(`<!doctype html><title>media</title><audio id="a"${pageMuted}></audio><video id="v"></video>`)
  })
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', () => { resolve() }))
  base = `http://127.0.0.1:${String((site.address() as { port: number }).port)}`
}, 30_000)
afterAll(async () => {
  await new Promise<void>(resolve => site.close(() => { resolve() }))
})

async function mutedState(page: Page): Promise<boolean[]> {
  return await page.$$eval('audio, video', els => els.map(el => (el as HTMLMediaElement).muted))
}

async function waitMuted(page: Page, expected: boolean): Promise<void> {
  await page.waitForFunction(
    (want: boolean) => Array.from(document.querySelectorAll('audio, video')).every(el => (el as HTMLMediaElement).muted === want),
    expected,
    { timeout: 10_000 },
  )
}

describe('the viewer sound button', () => {
  it('keeps a session muted across navigations and new tabs, then restores what each page had', async () => {
    const manager = new BrowserManager({ paceMs: 0 })
    try {
      expect(await manager.setMuted('nobody', true)).toBe('none')

      const session = await manager.session('mute')
      const first = await session.tab()
      await first.page.goto(`${base}/one`)
      expect(await mutedState(first.page)).toEqual([false, false])

      expect(await manager.setMuted('mute', true)).toBe('done')
      expect(session.isMuted()).toBe(true)
      expect(await mutedState(first.page)).toEqual([true, true])

      // A navigation loads fresh elements; they stay muted.
      await first.page.goto(`${base}/two`)
      await waitMuted(first.page, true)

      // So does a tab opened after the button was pressed, including one whose page muted itself.
      const second = await session.newTab()
      await second.page.goto(`${base}/page-muted`)
      await waitMuted(second.page, true)

      expect(await manager.setMuted('mute', false)).toBe('done')
      expect(session.isMuted()).toBe(false)
      expect(await mutedState(first.page)).toEqual([false, false])
      expect(await mutedState(second.page)).toEqual([true, false])

      // Unmuted again, a navigation leaves the page's own state alone.
      await first.page.goto(`${base}/three`)
      expect(await mutedState(first.page)).toEqual([false, false])
    } finally {
      await manager.dispose()
    }
  }, 120_000)
})
