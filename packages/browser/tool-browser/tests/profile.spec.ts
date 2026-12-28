import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BrowserManager } from '../src/session.ts'

let site: Server
let base = ''
const dirs: string[] = []

beforeAll(async () => {
  site = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    if (req.url === '/login') res.setHeader('set-cookie', 'ta_login=yes; Max-Age=3600; Path=/')
    res.end(`<!doctype html><title>cookie</title><p id="c">${req.headers.cookie ?? 'none'}</p>`)
  })
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', () => { resolve() }))
  base = `http://127.0.0.1:${String((site.address() as { port: number }).port)}`
}, 30_000)
afterAll(async () => {
  await new Promise<void>(resolve => site.close(() => { resolve() }))
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

async function cookieSeen(manager: BrowserManager, session: string, path: string): Promise<string> {
  const tab = await (await manager.session(session)).tab()
  await tab.page.goto(`${base}${path}`)
  return await tab.page.locator('#c').innerText()
}

describe('the persistent browser profile', () => {
  it('keeps a login between one session and the next, and nothing without it', async () => {
    const profileDir = mkdtempSync(join(tmpdir(), 'ta-profile-'))
    dirs.push(profileDir)

    const kept = new BrowserManager({ paceMs: 0, profileDir })
    try {
      expect(await cookieSeen(kept, 'first', '/login')).toBe('none')
      await kept.closeSession('first')
      // A different agent session, a new browser process, the same profile: the login is still there.
      expect(await cookieSeen(kept, 'second', '/')).toContain('ta_login=yes')
    } finally {
      await kept.dispose()
    }

    // Another process over the same folder still finds it, which is what survives a restart of the app.
    const restarted = new BrowserManager({ paceMs: 0, profileDir })
    try {
      expect(await cookieSeen(restarted, 'third', '/')).toContain('ta_login=yes')
    } finally {
      await restarted.dispose()
    }

    const isolated = new BrowserManager({ paceMs: 0 })
    try {
      expect(await cookieSeen(isolated, 'a', '/login')).toBe('none')
      await isolated.closeSession('a')
      expect(await cookieSeen(isolated, 'b', '/')).toBe('none')
    } finally {
      await isolated.dispose()
    }
  }, 120_000)

  it('gives a second session a copy of the logins while another holds the profile', async () => {
    const profileDir = mkdtempSync(join(tmpdir(), 'ta-profile-'))
    dirs.push(profileDir)
    const manager = new BrowserManager({ paceMs: 0, profileDir })
    try {
      await cookieSeen(manager, 'lead', '/login')
      expect(await cookieSeen(manager, 'child', '/')).toContain('ta_login=yes')
      // What the copy adds stays its own.
      await manager.peek('child')?.context.addCookies([{ name: 'only_child', value: '1', url: base }])
      expect(await cookieSeen(manager, 'lead', '/')).not.toContain('only_child')
      // The profile is free again as soon as its holder closes, also for a session that asks meanwhile.
      const closing = manager.closeSession('lead')
      const next = cookieSeen(manager, 'next', '/')
      await closing
      expect(await next).toContain('ta_login=yes')
      expect(await next).not.toContain('only_child')
      expect(await cookieSeen(manager, 'child', '/')).toContain('only_child')
    } finally {
      await manager.dispose()
    }
  }, 120_000)

  it('is free again after a browser that could not start', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ta-profile-'))
    dirs.push(root)
    const file = join(root, 'file')
    writeFileSync(file, '')
    const manager = new BrowserManager({ profileDir: join(file, 'profile') })
    await expect(manager.session('a').then(() => 'opened')).rejects.toThrow()
    rmSync(file)
    expect(await cookieSeen(manager, 'b', '/')).toBe('none')
    await manager.dispose()
  }, 60_000)
})

describe('the recording of a closed browser', () => {
  it('is still there after a restart, every time it is read', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ta-recordings-'))
    dirs.push(dataDir)
    const first = new BrowserManager({ paceMs: 0, dataDir })
    await cookieSeen(first, 'child', '/')
    await expect.poll(() => first.peek('child')?.active?.log.history().events.length ?? 0).toBeGreaterThan(0)
    await first.dispose()
    for (let restart = 0; restart < 2; restart++) {
      const ended = new BrowserManager({ dataDir }).ended('child')
      expect(ended?.status).toMatchObject({ open: false, ended: true })
      expect(ended?.logs.size).toBe(1)
    }
  }, 60_000)
})
