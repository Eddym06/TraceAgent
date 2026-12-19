import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RecordedEvent } from '../src/contract.ts'
import { RECORD_BINDING, recorderInitScript, rrwebBundle, TabLog } from '../src/recorder.ts'

const META = 4
const FULL = 2
const INCR = 3

const ev = (type: number, n = 0, data: unknown = { n }): RecordedEvent => ({ type, timestamp: n, data })

describe('recorder init script', () => {
  it('embeds the rrweb bundle once and always masks passwords', () => {
    expect(rrwebBundle()).toBe(rrwebBundle())
    const script = recorderInitScript()
    expect(script.startsWith(rrwebBundle())).toBe(true)
    expect(script).toContain('maskInputOptions: { password: true }')
    expect(script).toContain('maskAllInputs: false')
    expect(script).toContain('recordCanvas: true')
    expect(script).toContain('canvas: 2')
    expect(script).toContain(`window.${RECORD_BINDING}`)
    expect(script).toContain("blockSelector: '.ta-private'")
  })

  it('masks every input when asked', () => {
    expect(recorderInitScript({ maskAllInputs: true })).toContain('maskAllInputs: true')
    expect(recorderInitScript({ maskAllInputs: false })).toContain('maskAllInputs: false')
  })
})

describe('TabLog', () => {
  const dirs: string[] = []
  afterEach(() => {
    vi.useRealTimers()
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  const tmp = (): string => { const dir = mkdtempSync(join(tmpdir(), 'ta-rec-')); dirs.push(dir); return dir }
  const big = (): unknown => ({ blob: 'x'.repeat(2000) })

  it('numbers events from zero and ignores an empty batch', () => {
    const log = new TabLog('t1', undefined, 1e6, 1e6)
    log.push([])
    expect(log.next).toBe(0)
    log.push([ev(META), ev(FULL), ev(INCR)])
    expect(log.next).toBe(3)
  })

  it('counts as watched only while a live view polls', async () => {
    const log = new TabLog('t1', undefined, 1e6, 1e6)
    expect(log.watched()).toBe(false)
    const waiting = log.pull(0, 50)
    expect(log.watched()).toBe(true)
    await waiting
    expect(log.watched()).toBe(true)
    expect(log.watched(Date.now() + 60_000)).toBe(false)
  })

  it('annotates the stream with a custom event', () => {
    const log = new TabLog('t1', undefined, 1e6, 1e6)
    log.annotate('ta:action', { label: 'click' })
    const pulled = log.history().events
    expect(pulled).toHaveLength(1)
    expect(pulled[0]).toMatchObject({ type: 5, data: { tag: 'ta:action', payload: { label: 'click' } } })
  })

  it('returns immediately with new events and continues from the cursor', async () => {
    const log = new TabLog('t1', undefined, 1e6, 1e6)
    log.push([ev(META), ev(FULL, 1), ev(INCR, 2)])
    const first = await log.pull(0, 0)
    expect(first).toMatchObject({ tabId: 't1', next: 3, reset: true })
    expect(first.events).toHaveLength(3)
    log.push([ev(INCR, 3)])
    const second = await log.pull(3, 0)
    expect(second).toMatchObject({ next: 4, reset: false })
    expect(second.events).toHaveLength(1)
  })

  it('restarts from the newest snapshot, without waiting, when the cursor is past the log', async () => {
    const log = new TabLog('t1', undefined, 1e6, 1e6)
    log.push([ev(META, 1), ev(FULL, 2), ev(INCR, 3)])
    const started = Date.now()
    const pulled = await log.pull(50, 20_000)
    expect(Date.now() - started).toBeLessThan(1000)
    expect(pulled).toMatchObject({ reset: true, next: 3 })
    expect(pulled.events.map(e => e.timestamp)).toEqual([1, 2, 3])
  })

  it('starts a fresh pull at the newest full snapshot and its meta event', async () => {
    const log = new TabLog('t1', undefined, 1e6, 1e6)
    log.push([ev(META, 1), ev(FULL, 2), ev(INCR, 3), ev(META, 4), ev(FULL, 5), ev(INCR, 6)])
    const pulled = await log.pull(0, 0)
    expect(pulled.reset).toBe(true)
    expect(pulled.events.map(e => e.timestamp)).toEqual([4, 5, 6])
    expect(pulled.next).toBe(6)
  })

  it('starts at the snapshot itself when no meta event precedes it, and at the base when there is none', async () => {
    const lone = new TabLog('t1', undefined, 1e6, 1e6)
    lone.push([ev(FULL, 1), ev(INCR, 2)])
    expect((await lone.pull(0, 0)).events).toHaveLength(2)
    const headless = new TabLog('t2', undefined, 1e6, 1e6)
    headless.push([ev(INCR, 1), ev(INCR, 2)])
    expect((await headless.pull(0, 0)).events).toHaveLength(2)
    const empty = new TabLog('t3', undefined, 1e6, 1e6)
    expect(await empty.pull(0, 0)).toEqual({ tabId: 't3', events: [], next: 0, reset: true })
  })

  it('trims the head to the newest snapshot when over the memory budget', async () => {
    const log = new TabLog('t1', undefined, 3000, 1e6)
    log.push([ev(META, 1), ev(FULL, 2, big()), ev(INCR, 3)])
    expect(log.history().events).toHaveLength(3)
    log.push([ev(META, 4), ev(FULL, 5, big()), ev(INCR, 6)])
    expect(log.history().events.map(e => e.timestamp)).toEqual([4, 5, 6])
    expect(log.next).toBe(6)
  })

  it('keeps everything when over budget but no newer snapshot exists to cut at', () => {
    const log = new TabLog('t1', undefined, 1, 1e6)
    log.push([ev(INCR, 1), ev(INCR, 2)])
    expect(log.history().events).toHaveLength(2)
    const snapshotFirst = new TabLog('t2', undefined, 1, 1e6)
    snapshotFirst.push([ev(FULL, 1, big()), ev(INCR, 2)])
    expect(snapshotFirst.history().events).toHaveLength(2)
  })

  it('resets a client whose cursor points into trimmed history', async () => {
    const log = new TabLog('t1', undefined, 3000, 1e6)
    log.push([ev(META, 1), ev(FULL, 2, big()), ev(INCR, 3)])
    log.push([ev(META, 4), ev(FULL, 5, big()), ev(INCR, 6)])
    const pulled = await log.pull(2, 0)
    expect(pulled.reset).toBe(true)
    expect(pulled.events.map(e => e.timestamp)).toEqual([4, 5, 6])
    expect(pulled.next).toBe(6)
  })

  it('serves history from the oldest retained event with a continuing cursor', () => {
    const log = new TabLog('t1', undefined, 3000, 1e6)
    log.push([ev(META, 1), ev(FULL, 2, big()), ev(INCR, 3)])
    log.push([ev(META, 4), ev(FULL, 5, big()), ev(INCR, 6)])
    expect(log.history()).toMatchObject({ tabId: 't1', next: 6, reset: true })
  })

  it('holds a long-poll until events arrive', async () => {
    const log = new TabLog('t1', undefined, 1e6, 1e6)
    const waiting = log.pull(0, 5000)
    log.push([ev(INCR, 1)])
    const pulled = await waiting
    expect(pulled.events).toHaveLength(1)
  })

  it('returns an empty page when the wait times out', async () => {
    vi.useFakeTimers()
    const log = new TabLog('t1', undefined, 1e6, 1e6)
    log.push([ev(META), ev(FULL)])
    const waiting = log.pull(2, 100)
    await vi.advanceTimersByTimeAsync(100)
    expect(await waiting).toMatchObject({ events: [], next: 2, reset: false })
  })

  it('releases a long-poll when the caller aborts', async () => {
    const log = new TabLog('t1', undefined, 1e6, 1e6)
    const controller = new AbortController()
    const waiting = log.pull(0, 60_000, controller.signal)
    controller.abort()
    expect((await waiting).events).toEqual([])
  })

  it('releases pending long-polls when closed', async () => {
    const log = new TabLog('t1', undefined, 1e6, 1e6)
    const waiting = log.pull(0, 60_000)
    log.close()
    expect((await waiting).events).toEqual([])
  })

  it('appends events to an ndjson file and stops at the disk budget', async () => {
    const dir = join(tmp(), 'nested')
    const log = new TabLog('t1', dir, 1e6, 60)
    log.push([ev(INCR, 1), ev(INCR, 2)])
    log.push([ev(INCR, 3)])
    log.close()
    await new Promise(resolve => setTimeout(resolve, 50))
    const lines = readFileSync(join(dir, 't1.ndjson'), 'utf8').trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0] as string)).toMatchObject({ timestamp: 1 })
  })

  it('keeps appending to the same file while under the disk budget', async () => {
    const dir = tmp()
    const log = new TabLog('t1', dir, 1e6, 1e6)
    log.push([ev(INCR, 1)])
    log.push([ev(INCR, 2)])
    log.close()
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(readFileSync(join(dir, 't1.ndjson'), 'utf8').trim().split('\n')).toHaveLength(2)
  })

  it('stops writing when the directory cannot be created', () => {
    const dir = tmp()
    const log = new TabLog('t1', join(dir, 'file-not-dir', 'x'), 1e6, 1e6)
    const blocker = join(dir, 'file-not-dir')
    // A regular file where a directory is needed makes mkdirSync throw.
    writeFileSync(blocker, 'x')
    expect(() => { log.push([ev(INCR, 1)]) }).not.toThrow()
    expect(log.next).toBe(1)
  })

  it('survives a write stream that fails asynchronously', async () => {
    const dir = tmp()
    const log = new TabLog('t1', dir, 1e6, 1e6)
    log.push([ev(INCR, 1)])
    ;(log as unknown as { file: { emit: (name: string, error: Error) => void } }).file.emit('error', new Error('disk full'))
    log.push([ev(INCR, 2)])
    expect(log.next).toBe(2)
    log.close()
  })

  it('reads a closed recording back, skipping a line the exit cut short', async () => {
    const dir = tmp()
    const log = new TabLog('t1', dir, 1e6, 1e6)
    log.push([ev(META, 1), ev(FULL, 2), ev(INCR, 3)])
    log.close()
    await new Promise(resolve => setTimeout(resolve, 100))
    const file = join(dir, 't1.ndjson')
    writeFileSync(file, `${readFileSync(file, 'utf8')}{"type":3,"timest`)
    expect(TabLog.restore('t1', file)?.history().events.map(event => event.type)).toEqual([META, FULL, INCR])
    expect(TabLog.restore('t1', join(dir, 'missing.ndjson'))).toBeUndefined()
    writeFileSync(join(dir, 'empty.ndjson'), '')
    expect(TabLog.restore('t1', join(dir, 'empty.ndjson'))).toBeUndefined()
  })
})
