import { mkdtemp, mkdir, readdir, readFile, rm, writeFile, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { acquireMutationLease, leaseLockPath, processStartIdentity, reclaimIfStale, writeLeaseOwnerFile, type ProcessProbeOperations } from '../src/lease.ts'
import { LeaseUnsupportedError } from '../src/types.ts'

const temporaryPaths: string[] = []
afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('holds a root lease, rejects a concurrent owner, and releases by matching nonce', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-lease-'))
  temporaryPaths.push(parent)
  const store = join(parent, 'store')
  const root = join(parent, 'workspace')
  const lease = await acquireMutationLease(store, root, { sessionId: 's1', branchId: 'b1' })
  expect(leaseLockPath(store, root)).toContain('.lock')
  lease.assertHealthy()
  expect((await readdir(join(store, 'locks'))).map(name => name.slice(64)).sort()).toEqual(['.heartbeat', '.lock'])
  await expect(acquireMutationLease(store, root, { sessionId: 's2', branchId: 'b2' }, 0)).rejects.toThrow('busy')
  await expect(acquireMutationLease(store, root, { sessionId: 's2', branchId: 'b2' }, 60)).rejects.toThrow('busy')
  await lease.release()
  const next = await acquireMutationLease(store, root, { sessionId: 's2', branchId: 'b2' })
  await next.release()
  expect(await readdir(join(store, 'locks'))).toEqual([])
})

it('probes Windows and Linux process start identities and fails closed on ambiguity', async () => {
  const windows: ProcessProbeOperations = { run: async () => '12345\n', read: async () => '' }
  expect(await processStartIdentity(1, 'win32', windows)).toBe('12345')
  expect(await processStartIdentity(1, 'win32', { ...windows, run: async () => '  ' })).toBeUndefined()
  const fields = Array.from({ length: 20 }, () => '0')
  fields[18] = '9876'
  expect(await processStartIdentity(1, 'linux', { run: async () => '', read: async () => `1 (proc name) S ${fields.join(' ')}` })).toBe('9876')
  expect(await processStartIdentity(1, 'darwin', { run: async () => 'Mon Sep 27 10:00:00 2026', read: async () => '' })).toBe('Mon Sep 27 10:00:00 2026')
  expect(await processStartIdentity(1, 'darwin', { run: async () => '  ', read: async () => '' })).toBeUndefined()
  await expect(processStartIdentity(1, 'darwin', { run: async () => { throw Object.assign(new Error('gone'), { code: 1 }) }, read: async () => '' })).resolves.toBeUndefined()
  await expect(processStartIdentity(1, 'darwin', { run: async () => { throw Object.assign(new Error('ps missing'), { code: 'ENOENT' }) }, read: async () => '' })).rejects.toThrow('unavailable')
  await expect(processStartIdentity(1, 'darwin', { run: async () => { throw new Error('ambiguous') }, read: async () => '' })).rejects.toThrow('ambiguous')
  await expect(processStartIdentity(1, 'freebsd')).rejects.toBeInstanceOf(LeaseUnsupportedError)
  await expect(processStartIdentity(1, 'linux', { run: async () => '', read: async () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }) } })).resolves.toBeUndefined()
  await expect(processStartIdentity(1, 'linux', { run: async () => '', read: async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) } })).rejects.toThrow('denied')
  await expect(processStartIdentity(1, 'win32', { ...windows, run: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) } })).rejects.toThrow('unavailable')
  // The probe reads an absent process as an empty result instead of parsing
  // PowerShell's message, which is localized: any real failure stays ambiguous
  // whichever language the host speaks.
  await expect(processStartIdentity(1, 'win32', { ...windows, run: async () => { throw Object.assign(new Error('missing'), { stderr: 'No se puede encontrar un proceso con el identificador' }) } })).rejects.toThrow('ambiguous')
  await expect(processStartIdentity(1, 'win32', { ...windows, run: async () => { throw new Error('ambiguous') } })).rejects.toThrow('ambiguous')
  if (process.platform === 'linux') expect(await processStartIdentity(process.pid, 'linux')).toBeTypeOf('string')
  else expect(await processStartIdentity(process.pid, 'linux')).toBeUndefined()
})

it('fails closed when lease ownership changes before release', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-lease-owner-'))
  temporaryPaths.push(parent)
  const store = join(parent, 'store')
  const root = join(parent, 'workspace')
  const lease = await acquireMutationLease(store, root, { sessionId: 's', branchId: 'b' })
  await writeFile(leaseLockPath(store, root), JSON.stringify({ nonce: 'replaced' }))
  await expect(lease.release()).rejects.toThrow('ownership changed')
  await rm(leaseLockPath(store, root), { force: true })
  await rm(`${leaseLockPath(store, root).slice(0, -5)}.heartbeat`, { force: true })
})

it('reclaims a stale lease only after its process identity no longer matches', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-lease-stale-'))
  temporaryPaths.push(parent)
  const store = join(parent, 'store')
  const root = join(parent, 'workspace')
  const lockPath = leaseLockPath(store, root)
  const heartbeatPath = lockPath.slice(0, -5) + '.heartbeat'
  await mkdir(dirname(lockPath), { recursive: true })
  await writeFile(lockPath, JSON.stringify({ version: 1, root, sessionId: 'old', branchId: 'old', nonce: 'old-nonce', pid: process.pid, processStart: 'older-incarnation', acquiredAt: 0 }))
  await writeFile(heartbeatPath, 'old')
  const old = new Date(Date.now() - 31_000)
  await utimes(heartbeatPath, old, old)
  const reclaimed = await reclaimIfStale(lockPath, heartbeatPath, lockPath.slice(0, -5) + '.recovery', async () => undefined)
  expect(reclaimed).toBe(true)
  await expect(readFile(lockPath, 'utf8')).rejects.toThrow()
  await expect(readFile(heartbeatPath, 'utf8')).rejects.toThrow()
})

it('fails closed when process identity or hard-link support is unavailable', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-lease-unsupported-'))
  temporaryPaths.push(parent)
  const store = join(parent, 'store')
  const root = join(parent, 'workspace')
  await expect(acquireMutationLease(store, root, { sessionId: 's', branchId: 'b' }, 0, { probe: async () => undefined })).rejects.toThrow('cannot identify current process')
  await expect(acquireMutationLease(store, root, { sessionId: 's', branchId: 'b' }, 0, { probe: async () => 'started', hardLink: async () => { throw Object.assign(new Error('no hard links'), { code: 'EPERM' }) } })).rejects.toThrow('hard links are unavailable')
})

it('does not reclaim fresh, live, malformed, replaced, or recovery-locked leases', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-lease-guards-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'root')
  const lockPath = join(parent, 'owner.lock')
  const heartbeatPath = join(parent, 'owner.heartbeat')
  const recoveryPath = join(parent, 'owner.recovery')
  const record = { version: 1, root, sessionId: 's', branchId: 'b', nonce: 'nonce', pid: 4, processStart: 'started', acquiredAt: 1 }
  await writeFile(lockPath, JSON.stringify(record))
  await writeFile(heartbeatPath, 'fresh')
  expect(await reclaimIfStale(lockPath, heartbeatPath, recoveryPath, async () => undefined)).toBe(false)
  const old = new Date(Date.now() - 31_000)
  await utimes(heartbeatPath, old, old)
  expect(await reclaimIfStale(lockPath, heartbeatPath, recoveryPath, async () => 'started')).toBe(false)
  expect(await reclaimIfStale(lockPath, heartbeatPath, recoveryPath, async () => {
    await writeFile(lockPath, JSON.stringify({ ...record, nonce: 'replacement' }))
    return 'started-now'
  })).toBe(false)
  await writeFile(recoveryPath, 'held')
  expect(await reclaimIfStale(lockPath, heartbeatPath, recoveryPath)).toBe(false)
  await rm(recoveryPath)
  await writeFile(lockPath, 'invalid json')
  expect(await reclaimIfStale(lockPath, heartbeatPath, recoveryPath)).toBe(false)
  await writeFile(lockPath, JSON.stringify(record))
  await rm(heartbeatPath)
  expect(await reclaimIfStale(lockPath, heartbeatPath, recoveryPath, async () => undefined)).toBe(false)
  await expect(reclaimIfStale(lockPath, heartbeatPath, recoveryPath, async () => undefined, async () => { throw Object.assign(new Error('unsupported'), { code: 'EXDEV' }) })).rejects.toThrow('hard links are unavailable')
  await expect(reclaimIfStale(lockPath, heartbeatPath, recoveryPath, async () => undefined, async () => { throw Object.assign(new Error('I/O failure'), { code: 'EIO' }) })).rejects.toThrow('I/O failure')
  await expect(reclaimIfStale(lockPath, heartbeatPath, recoveryPath, async () => undefined, async () => { throw new Error('unclassified hard-link failure') })).rejects.toThrow('unclassified hard-link failure')
  await expect(acquireMutationLease(join(parent, 'unsupported-store'), join(parent, 'unsupported-root'), { sessionId: 's', branchId: 'b' }, 0, {
    probe: async () => 'started',
    hardLink: async () => { throw new Error('unclassified acquisition failure') },
  })).rejects.toThrow('unclassified acquisition failure')
})

it('cleans failed heartbeat replacements and marks a lease unhealthy', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-lease-heartbeat-'))
  temporaryPaths.push(parent)
  const target = join(parent, 'owner.json')
  await expect(writeLeaseOwnerFile(target, { version: 1, root: parent, sessionId: 's', branchId: 'b', nonce: 'n', pid: process.pid, processStart: 'started', acquiredAt: Date.now() }, async () => { throw new Error('replace failed') })).rejects.toThrow('replace failed')
  expect(await (await import('node:fs/promises')).readdir(parent)).toEqual([])
  let writes = 0
  const lease = await acquireMutationLease(join(parent, 'store'), join(parent, 'root'), { sessionId: 's', branchId: 'b' }, 100, {
    writeOwner: async (path, record) => {
      writes += 1
      if (writes > 1) throw new Error('heartbeat failed')
      await writeLeaseOwnerFile(path, record)
    },
    heartbeatMs: 1,
  })
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(() => { lease.assertHealthy() }).toThrow('heartbeat failed')
  await lease.release()
})

it('removes a claimed hard link if owner-file setup fails', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-lease-claimed-'))
  temporaryPaths.push(parent)
  const store = join(parent, 'store')
  const root = join(parent, 'root')
  const lockPath = leaseLockPath(store, root)
  await expect(acquireMutationLease(store, root, { sessionId: 's', branchId: 'b' }, 0, {
    hardLink: async (source, destination) => {
      await writeFile(destination, await readFile(source, 'utf8'))
      throw Object.assign(new Error('post-claim failure'), { code: 'EIO' })
    },
  })).rejects.toThrow('post-claim failure')
  await expect(readFile(lockPath, 'utf8')).rejects.toThrow()
})

it('does not remove a lock whose nonce changed during failed setup', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-lease-replaced-'))
  temporaryPaths.push(parent)
  const store = join(parent, 'store')
  const root = join(parent, 'root')
  const lockPath = leaseLockPath(store, root)
  await expect(acquireMutationLease(store, root, { sessionId: 's', branchId: 'b' }, 0, {
    hardLink: async (_source, destination) => {
      await writeFile(destination, JSON.stringify({ nonce: 'another-owner' }))
      throw Object.assign(new Error('post-claim failure'), { code: 'EIO' })
    },
  })).rejects.toThrow('post-claim failure')
  expect((JSON.parse(await readFile(lockPath, 'utf8')) as { nonce: string }).nonce).toBe('another-owner')
})
