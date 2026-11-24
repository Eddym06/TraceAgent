/**
 * Settings validation, the activity windows that attribute a change, and the
 * registry that owns one tracker per session and bounds how many run at once.
 */

import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createExternalTimeline } from '@eddym06/traceagent-workspace-change-journal'
import { resolveExternalWatchConfig } from '../src/external-watch.ts'
import { createActivityTracker, createExternalWatchRegistry } from '../src/external-watch-registry.ts'
import { cleanupHomes, makeHome, scripted, sleep } from './external-watch-kit.ts'

afterEach(cleanupHomes)

describe('resolveExternalWatchConfig', () => {
  it('is disabled by default and derives the hash cap from the journal', () => {
    const resolved = resolveExternalWatchConfig(undefined, 'x', 1234.9)
    expect(resolved.enabled).toBe(false)
    expect(resolved.maxHashBytes).toBe(1234)
    expect(Object.isFrozen(resolved)).toBe(true)
  })

  it('keeps explicit values', () => {
    const resolved = resolveExternalWatchConfig({ enabled: true, batchMs: 7, maxRestarts: 0, maxHashBytes: 99 }, 'x', 1000)
    expect(resolved).toMatchObject({ enabled: true, batchMs: 7, maxRestarts: 0, maxHashBytes: 99 })
  })

  it.each([
    ['batchMs'], ['maxBatchPaths'], ['maxIndexFiles'], ['maxWalkMs'], ['maxHashBytes'], ['maxRecordsPerSession'],
    ['maxWatchers'], ['flushTimeoutMs'], ['startTimeoutMs'], ['ioConcurrency'], ['ownWriteSettleMs'], ['restartDelayMs'],
  ] as const)('rejects a %s that is not a positive integer', (field) => {
    for (const value of [0, -1, 1.5, Number.NaN, Infinity]) {
      expect(() => resolveExternalWatchConfig({ [field]: value }, 'cfg', 100)).toThrow(`cfg.${field} must be a positive integer`)
    }
  })

  it('rejects a non-boolean enabled flag, a negative restart budget, and a cap below two records', () => {
    expect(() => resolveExternalWatchConfig({ enabled: 'yes' as never }, 'cfg', 100)).toThrow('cfg.enabled must be a boolean')
    expect(() => resolveExternalWatchConfig({ maxRestarts: -1 }, 'cfg', 100)).toThrow('cfg.maxRestarts must be zero or a positive integer')
    expect(() => resolveExternalWatchConfig({ maxRecordsPerSession: 1 }, 'cfg', 100)).toThrow('cfg.maxRecordsPerSession must be at least 2')
  })
})

describe('activity windows', () => {
  it('is idle with no tool, shell while a command runs, and tool while another tool runs', () => {
    let clock = 1000
    const activity = createActivityTracker(() => clock)
    expect(activity.snapshot(0, undefined)).toEqual({ phase: 'idle' })
    const endRead = activity.begin('read', false, false)
    expect(activity.snapshot(0, 3)).toEqual({ phase: 'tool', turn: 3 })
    const endBash = activity.begin('bash', true, true)
    expect(activity.snapshot(0, 3)).toEqual({ phase: 'shell', turn: 3, tools: ['bash'] })
    endBash()
    endRead()
    clock = 2000
    expect(activity.snapshot(1500, undefined)).toEqual({ phase: 'idle' })
    expect(activity.snapshot(900, undefined)).toEqual({ phase: 'shell', tools: ['bash'] })
  })

  it('lists untracked tools that are not shells without calling the phase shell', () => {
    const activity = createActivityTracker(() => 5)
    activity.begin('mcp__docs__lookup', false, true)
    expect(activity.snapshot(0, undefined)).toEqual({ phase: 'tool', tools: ['mcp__docs__lookup'] })
  })

  it('records the end of a run once and drops runs older than the retention window', () => {
    let clock = 0
    const activity = createActivityTracker(() => clock)
    const end = activity.begin('bash', true, true)
    clock = 10
    end()
    clock = 20
    end()
    expect(activity.snapshot(15, undefined)).toEqual({ phase: 'idle' })
    expect(activity.snapshot(10, undefined)).toEqual({ phase: 'shell', tools: ['bash'] })
    clock = 100_000
    activity.begin('read', false, false)
    expect(activity.snapshot(0, undefined)).toEqual({ phase: 'tool' })
  })

  it('uses the wall clock when none is supplied', () => {
    const activity = createActivityTracker()
    const end = activity.begin('bash', true, true)
    end()
    expect(activity.snapshot(Date.now() - 1000, undefined).phase).toBe('shell')
  })
})

async function registryRig(config: Parameters<typeof resolveExternalWatchConfig>[0] = {}, backend = scripted()) {
  const home = await makeHome()
  const warnings: string[] = []
  const seen: Array<{ session: string; path: string | undefined }> = []
  const registry = createExternalWatchRegistry({
    timeline: createExternalTimeline({ root: home.journalRoot }),
    config: resolveExternalWatchConfig({ enabled: true, batchMs: 20, ...config }, 'test', 1024 * 1024),
    exclusions: { directories: [], extensions: [] },
    backend: backend.backend,
    onRecord: (session, record) => { seen.push({ session, path: record.path }) },
    warn: (message) => { warnings.push(message) },
  })
  return { home, registry, backend, warnings, seen }
}

describe('the registry', () => {
  it('starts one tracker per session, reuses it, and shares a start that is in flight', async () => {
    const { home, registry, backend } = await registryRig()
    const [a, b] = await Promise.all([registry.ensure('s1', home.root, false), registry.ensure('s1', home.root, false)])
    expect(a).toBeDefined()
    expect(a).toBe(b)
    expect(await registry.ensure('s1', home.root, false)).toBe(a)
    expect(registry.get('s1')).toBe(a)
    expect(registry.get('other')).toBeUndefined()
    expect(backend.starts).toBe(1)
    await registry.stopAll()
  })

  it('replaces a tracker when the session moves to another workspace root', async () => {
    const { home, registry, backend } = await registryRig()
    const other = await makeHome()
    const first = await registry.ensure('s1', home.root, false)
    const second = await registry.ensure('s1', other.root, false)
    expect(second).not.toBe(first)
    expect(first?.running).toBe(false)
    expect(backend.starts).toBe(2)
    await registry.stopAll()
  })

  it('stops the least recently used idle tracker when the limit is reached', async () => {
    const { home, registry } = await registryRig({ maxWatchers: 2 })
    const second = await makeHome()
    const third = await makeHome()
    const a = await registry.ensure('a', home.root, false)
    const b = await registry.ensure('b', second.root, false)
    await sleep(5)
    registry.get('a')
    await sleep(5)
    const c = await registry.ensure('c', third.root, false)
    expect(c).toBeDefined()
    expect(b?.running).toBe(false)
    expect(a?.running).toBe(true)
    expect(registry.get('b')).toBeUndefined()
    await registry.stopAll()
  })

  it('refuses a new watcher when every running one belongs to an open turn', async () => {
    const { home, registry, warnings } = await registryRig({ maxWatchers: 1 })
    const second = await makeHome()
    const a = await registry.ensure('a', home.root, false)
    registry.setTurn('a', 4)
    expect(await registry.ensure('b', second.root, false)).toBeUndefined()
    expect(a?.running).toBe(true)
    expect(warnings.some(message => message.includes('limit (1) reached'))).toBe(true)
    registry.setTurn('a', undefined)
    expect(await registry.ensure('b', second.root, false)).toBeDefined()
    expect(a?.running).toBe(false)
    await registry.stopAll()
  })

  it('returns no tracker, and forgets the session, when the watcher cannot start', async () => {
    const backend = scripted()
    backend.failures.count = 1
    const { home, registry, warnings } = await registryRig({}, backend)
    expect(await registry.ensure('s1', home.root, false)).toBeUndefined()
    expect(registry.get('s1')).toBeUndefined()
    expect(warnings.some(message => message.includes('could not start for session s1'))).toBe(true)
    // The next turn tries again.
    expect(await registry.ensure('s1', home.root, false)).toBeDefined()
    await registry.stopAll()
  })

  it('returns the tracker once the watcher is up even if indexing is still running, and waits no longer than the start timeout', async () => {
    const backend = scripted()
    backend.delay.ms = 400
    const { home, registry } = await registryRig({ startTimeoutMs: 50 }, backend)
    const started = Date.now()
    const tracker = await registry.ensure('s1', home.root, false)
    expect(Date.now() - started).toBeLessThan(380)
    expect(tracker).toBeDefined()
    await registry.stopAll()
  })

  it('passes mutation notices to the tracker whose workspace contains the path', async () => {
    const { home, registry, seen } = await registryRig()
    const other = await makeHome()
    await registry.ensure('s1', home.root, false)
    await registry.ensure('s2', other.root, false)
    const own = join(home.root, 'own.txt')
    registry.mutating(own)
    await writeFile(own, 'x')
    registry.absorb(own)
    registry.absorb(join(other.home, 'outside-both.txt'))
    await sleep(50)
    expect(seen).toEqual([])
    await registry.stopAll()
  })

  it('keeps one activity tracker per session and drops it with the session', async () => {
    const { home, registry } = await registryRig()
    await registry.ensure('s1', home.root, false)
    const activity = registry.activity('s1')
    expect(registry.activity('s1')).toBe(activity)
    await registry.stop('s1')
    expect(registry.activity('s1')).not.toBe(activity)
    await registry.stop('never-started')
    await registry.stopAll()
  })

  it('refuses new trackers after it was stopped and survives a root that vanished', async () => {
    const { home, registry } = await registryRig()
    await registry.stopAll()
    expect(await registry.ensure('s1', home.root, false)).toBeUndefined()
    const second = await registryRig()
    await rm(second.home.root, { recursive: true })
    expect(await second.registry.ensure('s1', second.home.root, false)).toBeUndefined()
    await second.registry.stopAll()
  })

  it('announces the start of a session that ran before', async () => {
    const { home, registry, seen } = await registryRig()
    await registry.ensure('s1', home.root, true)
    await sleep(50)
    expect(seen.some(entry => entry.session === 's1' && entry.path === undefined)).toBe(true)
    await registry.stopAll()
  })
})
