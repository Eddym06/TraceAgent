/**
 * The vault on disk: one folder that holds the encrypted entries (`vault.json`)
 * and the protected master key (`key.json`). Each value is sealed with
 * AES-256-GCM under the master key, and its name, visibility, hosts, and
 * command consent are authenticated with it, so an edited or swapped record
 * fails to open instead of widening what the user agreed to.
 * @module @eddym06/traceagent-envyclock/vault
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { withFileLock, writeFileAtomic } from '@eddym06/traceagent-atomic-write'
import type { EnvyClockCommandUse, EnvyClockEntryInfo, EnvyClockProtection } from './types.ts'
import { hideFolder, protectForUser, unprotectForUser } from './win32.ts'

const VAULT_FILENAME = 'vault.json'
const KEY_FILENAME = 'key.json'
const FILE_MODE = 0o600
const FOLDER_MODE = 0o700
const KEY_BYTES = 32
const NONCE_BYTES = 12

/** One decrypted entry. */
export interface VaultEntry {
  /** Everything about the entry except its value. */
  readonly info: EnvyClockEntryInfo
  /** The plain value. */
  readonly value: string
}

/** Decrypted vault content. */
export interface VaultContent {
  /** Stored entries. */
  readonly entries: readonly VaultEntry[]
  /** Memory note ids by notebook: `global`, or `workspace:` and the folder. */
  readonly notes: Readonly<Record<string, string>>
}

/** Stable vault failure. Messages never quote file content. */
export class VaultError extends Error {
  /**
   * @param message - what cannot be done, and what the user can do about it.
   * @param options - the underlying failure.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'VaultError'
  }
}

const commandUse = z.enum(['ask', 'allow'])

const sealedEntrySchema = z.object({
  name: z.string(),
  scope: z.enum(['workspace', 'global']),
  workspace: z.string().optional(),
  label: z.string(),
  purpose: z.string(),
  hosts: z.array(z.string()),
  commands: commandUse,
  createdAt: z.string(),
  updatedAt: z.string(),
  nonce: z.string(),
  tag: z.string(),
  data: z.string(),
}).strict()

const vaultSchema = z.object({
  version: z.literal(1),
  entries: z.array(sealedEntrySchema),
  notes: z.record(z.string(), z.string()),
}).strict()

const keySchema = z.object({
  version: z.literal(1),
  protection: z.enum(['windows-account', 'key-file']),
  key: z.string(),
}).strict()

type SealedEntry = z.infer<typeof sealedEntrySchema>

/** Bytes a sealed value is bound to; changing any of these facts on disk makes the value unreadable. */
function boundFacts(entry: Pick<EnvyClockEntryInfo, 'name' | 'scope' | 'workspace' | 'hosts' | 'commands'>): Buffer {
  return Buffer.from(JSON.stringify([
    entry.name, entry.scope, entry.workspace ?? null, entry.hosts, entry.commands satisfies EnvyClockCommandUse,
  ]), 'utf8')
}

function seal(entry: VaultEntry, key: Buffer): SealedEntry {
  const nonce = randomBytes(NONCE_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(boundFacts(entry.info))
  const data = Buffer.concat([cipher.update(entry.value, 'utf8'), cipher.final()])
  return { ...entry.info, nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') }
}

function unseal(sealed: SealedEntry, key: Buffer): VaultEntry {
  const { nonce, tag, data, workspace, ...facts } = sealed
  const info: EnvyClockEntryInfo = { ...facts, ...workspace === undefined ? {} : { workspace } }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'base64'), { authTagLength: 16 })
  decipher.setAAD(boundFacts(info))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return { info, value: Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8') }
}

async function readIfPresent(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/** The vault folder: reads and serialized read-modify-write over the decrypted content. */
export class VaultFile {
  private readonly vaultPath: string
  private readonly keyPath: string
  private key: Buffer | undefined

  /**
   * @param folder - absolute path of the vault folder; created on the first write.
   * @param platform - operating system whose key protection applies.
   */
  constructor(readonly folder: string, private readonly platform: NodeJS.Platform) {
    this.vaultPath = join(folder, VAULT_FILENAME)
    this.keyPath = join(folder, KEY_FILENAME)
  }

  /** How the master key is protected on this system. */
  get protection(): EnvyClockProtection {
    return this.platform === 'win32' ? 'windows-account' : 'key-file'
  }

  /** The master key once a read or write needed it; masking hides it like a stored value. */
  get masterKey(): Buffer | undefined {
    return this.key
  }

  /**
   * Read and decrypt the current content.
   * @returns the content; empty while nothing was ever stored.
   * @throws {VaultError} when a file is damaged, was edited, or belongs to another account.
   */
  async read(): Promise<VaultContent> {
    const text = await readIfPresent(this.vaultPath)
    if (text === undefined) return { entries: [], notes: {} }
    try {
      const stored = vaultSchema.parse(JSON.parse(text))
      if (stored.entries.length === 0) return { entries: [], notes: stored.notes }
      const key = await this.openKey()
      if (key === undefined) throw new Error('key.json is missing')
      return { entries: stored.entries.map(entry => unseal(entry, key)), notes: stored.notes }
    } catch (error) {
      throw new VaultError(
        `EnvyClock cannot open its vault at ${this.folder}. It may be damaged, edited by hand, or copied from another account.`
        + ' Move that folder away to start with an empty vault.',
        { cause: error },
      )
    }
  }

  /**
   * Change the content while holding the cross-process writer lock.
   * @param change - receives the current content and returns the next one.
   * @returns the content after the write.
   */
  async modify(change: (current: VaultContent) => VaultContent): Promise<VaultContent> {
    await this.prepareFolder()
    return await withFileLock(this.vaultPath, async () => {
      const next = change(await this.read())
      const key = await this.openKey() ?? await this.createKey()
      await this.write(this.vaultPath, {
        version: 1,
        entries: next.entries.map(entry => seal(entry, key)),
        notes: next.notes,
      })
      return next
    })
  }

  private async prepareFolder(): Promise<void> {
    const created = await mkdir(this.folder, { recursive: true, mode: FOLDER_MODE })
    // The mode above is subject to the umask and skips a folder that already exists.
    await chmod(this.folder, FOLDER_MODE)
    // The attribute only keeps the folder out of sight, so a refusal is not a failure.
    if (created !== undefined && this.platform === 'win32') await hideFolder(this.folder)
  }

  private async openKey(): Promise<Buffer | undefined> {
    if (this.key !== undefined) return this.key
    const text = await readIfPresent(this.keyPath)
    if (text === undefined) return undefined
    const stored = keySchema.parse(JSON.parse(text))
    const bytes = Buffer.from(stored.key, 'base64')
    this.key = stored.protection === 'windows-account' ? await unprotectForUser(bytes) : bytes
    return this.key
  }

  private async createKey(): Promise<Buffer> {
    const key = randomBytes(KEY_BYTES)
    const stored = this.protection === 'windows-account' ? await protectForUser(key) : key
    await this.write(this.keyPath, { version: 1, protection: this.protection, key: stored.toString('base64') })
    this.key = key
    return key
  }

  private async write(path: string, content: z.infer<typeof vaultSchema> | z.infer<typeof keySchema>): Promise<void> {
    await writeFileAtomic(path, `${JSON.stringify(content, null, 2)}\n`, { mode: FILE_MODE, dirMode: FOLDER_MODE })
  }
}
