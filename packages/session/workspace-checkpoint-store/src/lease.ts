import { randomUUID, createHash } from 'node:crypto'
import { link, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { execFile as execFileCallback } from 'node:child_process'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'
import { LeaseUnsupportedError } from './types.ts'

const execFile = promisify(execFileCallback)
const HEARTBEAT_MS = 5_000
const STALE_AFTER_MS = 30_000
const RETRY_MS = 50
let currentProcessStart: Promise<string | undefined> | undefined

interface LeaseRecord {
  version: 1
  root: string
  sessionId: string
  branchId: string
  nonce: string
  pid: number
  processStart: string
  acquiredAt: number
}

/** Lease that lets one process change a root's checkpoints. */
export interface MutationLease {
  assertHealthy(): void
  release(): Promise<void>
}

function keyFor(root: string): string {
  return createHash('sha256').update(resolve(root)).digest('hex')
}

/** Operations for checking whether a lease owner's process is alive. */
export interface ProcessProbeOperations {
  run(command: string, args?: string[]): Promise<string>
  read(path: string): Promise<string>
}

const HOST_PROCESS_PROBE: ProcessProbeOperations = {
  async run(command, args = []) {
    const { stdout } = await execFile(command, args, { windowsHide: true })
    return stdout
  },
  async read(path) { return await readFile(path, 'utf8') },
}

/**
 * Read when a process started, so a reused process id is not mistaken for the owner.
 * @param pid - process id to check.
 * @param platform - platform whose process table is read.
 * @param operations - process probe operations.
 * @returns resolves with the process start identity, or `undefined` when the process is gone.
 */
export async function processStartIdentity(
  pid: number, platform = process.platform, operations = HOST_PROCESS_PROBE,
): Promise<string | undefined> {
  if (platform === 'win32') {
    try {
      // A missing process is reported as an empty probe rather than an error:
      // PowerShell localizes its message, so matching the English text would
      // read a dead pid as an unsupported lease.
      const identity = (await operations.run('powershell.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        `$target = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; `
        + 'if ($null -eq $target) { \'\' } else { $target.StartTime.ToUniversalTime().Ticks }',
      ])).trim()
      return identity === '' ? undefined : identity
    } catch (error) {
      const probeError = error as NodeJS.ErrnoException & { stderr?: string }
      if (probeError.code === 'ENOENT') throw new LeaseUnsupportedError('PowerShell process-start probe is unavailable')
      throw new LeaseUnsupportedError(`process-start probe for pid ${pid} was ambiguous`)
    }
  }
  if (platform === 'linux') {
    try {
      const stat = await operations.read(`/proc/${pid}/stat`)
      const end = stat.lastIndexOf(')')
      const fields = stat.slice(end + 2).split(' ')
      return fields[19]
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }
  if (platform === 'darwin') {
    try {
      const identity = (await operations.run('ps', ['-o', 'lstart=', '-p', String(pid)])).trim()
      return identity === '' ? undefined : identity
    } catch (error) {
      const code = (error as { code?: unknown }).code
      if (code === 'ENOENT') throw new LeaseUnsupportedError('ps process-start probe is unavailable')
      if (code === 1) return undefined
      throw new LeaseUnsupportedError(`process-start probe for pid ${pid} was ambiguous`)
    }
  }
  throw new LeaseUnsupportedError(`reliable process-start identity is unavailable on ${platform}`)
}

/**
 * Write the file that names a lease's owner.
 * @param path - owner file to write.
 * @param record - lease owner record.
 * @param replace - moves the temporary file into place.
 */
export async function writeLeaseOwnerFile(
  path: string, record: LeaseRecord, replace: (temporary: string, path: string) => Promise<void> = rename,
): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' })
    await replace(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

/**
 * Create a hard link, retrying the codes a busy Windows volume reports while a
 * fresh handle is still closing. A volume that genuinely cannot link reports
 * ENOTSUP/EOPNOTSUPP/EXDEV and keeps failing through every attempt.
 * @param existingPath - the file to link.
 * @param newPath - the link to create.
 * @returns nothing once the link exists.
 */
async function linkWithRetry(existingPath: string, newPath: string): Promise<void> {
  const transient = new Set(['EPERM', 'EACCES', 'EBUSY'])
  for (let attempt = 1; ; attempt += 1) {
    try {
      await link(existingPath, newPath)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EEXIST' || attempt >= 5 || !transient.has(code ?? '')) throw error
      await new Promise<void>((resolve) => { setTimeout(resolve, attempt * 10) })
    }
  }
}

/**
 * Remove a lease whose owner process is gone.
 * @param lockPath - lease lock file.
 * @param heartbeatPath - lease heartbeat file.
 * @param recoveryPath - file used while reclaiming.
 * @param probe - reads a process start identity.
 * @param hardLink - creates a hard link.
 * @returns resolves `true` when the lease was stale and is now free.
 */
export async function reclaimIfStale(
  lockPath: string,
  heartbeatPath: string,
  recoveryPath: string,
  probe: (pid: number) => Promise<string | undefined> = processStartIdentity,
  hardLink: (existingPath: string, newPath: string) => Promise<void> = linkWithRetry,
): Promise<boolean> {
  const recoveryTemp = `${recoveryPath}.${randomUUID()}.tmp`
  try {
    await writeFile(recoveryTemp, `${process.pid}`, { mode: 0o600, flag: 'wx' })
    await hardLink(recoveryTemp, recoveryPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    if (['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      throw new LeaseUnsupportedError('atomic hard links are unavailable for mutation leases')
    }
    throw error
  } finally {
    await rm(recoveryTemp, { force: true })
  }
  try {
    let record: LeaseRecord
    try {
      record = JSON.parse(await readFile(lockPath, 'utf8')) as LeaseRecord
      const stat = await lstat(heartbeatPath)
      if (Date.now() - stat.mtimeMs < STALE_AFTER_MS) return false
    } catch {
      return false
    }
    const liveStart = await probe(record.pid)
    if (liveStart !== undefined && liveStart === record.processStart) return false
    const reread = JSON.parse(await readFile(lockPath, 'utf8')) as LeaseRecord
    if (reread.nonce !== record.nonce) return false
    const quarantine = `${lockPath}.${record.nonce}.stale`
    await rename(lockPath, quarantine)
    await rm(heartbeatPath, { force: true })
    await rm(quarantine, { force: true })
    return true
  } finally {
    await rm(recoveryPath, { force: true })
  }
}

/** Store internals that manage lease files. */
export interface LeaseInternals {
  probe?: (pid: number) => Promise<string | undefined>
  hardLink?: (existingPath: string, newPath: string) => Promise<void>
  heartbeatMs?: number
  writeOwner?: typeof writeLeaseOwnerFile
}

/**
 * Acquire the cross-process mutation lease described by the Fase 0 policy.
 * @param storePath - directory that holds the checkpoint store.
 * @param root - workspace root directory.
 * @param owner - agent that owns the work.
 * @param waitMs - how long to wait, in milliseconds.
 * @param internals - store internals that own the lease file.
 * @returns resolves with the held lease.
 */
export async function acquireMutationLease(
  storePath: string,
  root: string,
  owner: { sessionId: string; branchId: string },
  waitMs = 10_000,
  internals: LeaseInternals = {},
): Promise<MutationLease> {
  const locks = join(resolve(storePath), 'locks')
  await mkdir(locks, { recursive: true, mode: 0o700 })
  const key = keyFor(root)
  const lockPath = join(locks, `${key}.lock`)
  const heartbeatPath = join(locks, `${key}.heartbeat`)
  const recoveryPath = join(locks, `${key}.recovery`)
  let processStart: string | undefined
  const probe = internals.probe ?? processStartIdentity
  const hardLink = internals.hardLink ?? linkWithRetry
  const writeOwner = internals.writeOwner ?? writeLeaseOwnerFile
  if (probe === processStartIdentity) {
    currentProcessStart ??= processStartIdentity(process.pid)
    processStart = await currentProcessStart
  } else {
    processStart = await probe(process.pid)
  }
  if (processStart === undefined) throw new LeaseUnsupportedError(`cannot identify current process ${process.pid}`)
  const record: LeaseRecord = {
    version: 1, root: resolve(root), ...owner, nonce: randomUUID(), pid: process.pid, processStart, acquiredAt: Date.now(),
  }
  const temporary = `${lockPath}.${record.nonce}.tmp`
  const deadline = Date.now() + waitMs
  for (;;) {
    await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' })
    try {
      await hardLink(temporary, lockPath)
      await writeOwner(heartbeatPath, record)
      break
    } catch (error) {
      await rm(temporary, { force: true })
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EEXIST') {
        try {
          const actual = JSON.parse(await readFile(lockPath, 'utf8')) as LeaseRecord
          if (actual.nonce === record.nonce) await rm(lockPath, { force: true })
        } catch { /* preserve the original acquisition error when ownership cannot be proven */ }
        if (['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(code ?? '')) throw new LeaseUnsupportedError('atomic hard links are unavailable for mutation leases')
        throw error
      }
      await reclaimIfStale(lockPath, heartbeatPath, recoveryPath, probe, hardLink)
      if (Date.now() >= deadline) throw new Error(`mutation lease is busy: ${root}`)
      await new Promise(resolveDelay => setTimeout(resolveDelay, RETRY_MS))
    }
  }
  // The lock is a second link to the same file. Another program holding the temporary
  // name open leaves one file behind; it must not cost the lease already held.
  await rm(temporary, { force: true, maxRetries: 3 }).catch(() => undefined)
  let heartbeatError: unknown
  const heartbeat = setInterval(() => {
    void writeOwner(heartbeatPath, record).catch((error: unknown) => { heartbeatError = error })
  }, internals.heartbeatMs ?? HEARTBEAT_MS)
  heartbeat.unref()
  return {
    assertHealthy() {
      if (heartbeatError !== undefined) throw new Error('mutation lease heartbeat failed', { cause: heartbeatError })
    },
    async release() {
      clearInterval(heartbeat)
      const actual = JSON.parse(await readFile(lockPath, 'utf8')) as LeaseRecord
      if (actual.nonce !== record.nonce) throw new Error('mutation lease ownership changed before release')
      await rm(lockPath)
      await rm(heartbeatPath, { force: true })
    },
  }
}

/**
 * The lock file that guards a root's lease.
 * @param storePath - directory of the checkpoint store.
 * @param root - workspace root the lease guards.
 * @returns the lock file path.
 */
export function leaseLockPath(storePath: string, root: string): string {
  return join(resolve(storePath), 'locks', `${keyFor(root)}.lock`)
}
