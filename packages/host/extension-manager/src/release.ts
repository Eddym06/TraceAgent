/** Find the published installer and download it, checking that it is the published file. */

import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ExtensionProblemCode } from './types.ts'

/** A step that did not finish, with the code the page explains. */
export class ExtensionFailure extends Error {
  /**
   * @param code - what went wrong.
   * @param detail - technical reason, if there is one worth showing.
   */
  constructor(readonly code: ExtensionProblemCode, readonly detail = '') {
    super(detail === '' ? code : `${code}: ${detail}`)
    this.name = 'ExtensionFailure'
  }
}

/** One published installer. */
export interface PublishedInstaller {
  readonly name: string
  readonly version: string
  readonly url: string
  readonly bytes: number
  /** Lowercase hex SHA-256 that the publisher's page declares for the file. */
  readonly sha256: string
}

/** Where a program is published. */
export interface ReleaseSource {
  /** Address of the latest release, as GitHub's API describes it. */
  readonly latest: string
  /** Prefix every accepted download address has. */
  readonly downloads: string
  /** File name of the installer; its first group is the version. */
  readonly asset: RegExp
}

const DIGEST = /^sha256:([0-9a-f]{64})$/

/**
 * Find the newest published installer.
 * @param source - where to look.
 * @param signal - cancels the request.
 * @returns the installer, or undefined when nothing is published.
 * @throws {ExtensionFailure} `lookup` when the answer cannot be read or gives no checksum for the file.
 */
export async function findInstaller(source: ReleaseSource, signal: AbortSignal): Promise<PublishedInstaller | undefined> {
  let response: Response
  try {
    response = await fetch(source.latest, { signal, headers: { accept: 'application/vnd.github+json' } })
  } catch (error) {
    throw new ExtensionFailure('lookup', (error as Error).message)
  }
  if (response.status === 404) return undefined
  if (!response.ok) throw new ExtensionFailure('lookup', `HTTP ${String(response.status)}`)
  const release = await response.json() as {
    assets?: { name?: string; size?: number; digest?: string | null; browser_download_url?: string }[]
  }
  for (const asset of release.assets ?? []) {
    const version = source.asset.exec(asset.name ?? '')?.[1]
    if (asset.name === undefined || version === undefined) continue
    const sha256 = DIGEST.exec(asset.digest ?? '')?.[1]
    const url = asset.browser_download_url ?? ''
    if (sha256 === undefined || asset.size === undefined || !url.startsWith(source.downloads)) {
      throw new ExtensionFailure('lookup', `${asset.name} is published without a checksum`)
    }
    return { name: asset.name, version, url, bytes: asset.size, sha256 }
  }
  return undefined
}

/**
 * Download an installer and check it. Nothing may run the file unless this returns.
 * @param installer - what to download.
 * @param path - file to write; its folder must exist and belong to this download.
 * @param signal - cancels the download.
 * @param onProgress - receives the whole percentage each time it changes.
 * @throws {ExtensionFailure} `download` when it does not arrive whole, `checksum` when it is another file.
 */
export async function downloadInstaller(
  installer: PublishedInstaller, path: string, signal: AbortSignal, onProgress: (percent: number) => void,
): Promise<void> {
  const hash = createHash('sha256')
  let received = 0
  let shown = -1
  try {
    const response = await fetch(installer.url, { signal })
    if (!response.ok || response.body === null) throw new Error(`HTTP ${String(response.status)}`)
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        received += chunk.byteLength
        if (received > installer.bytes) {
          done(new Error('the file is larger than the published one'))
          return
        }
        hash.update(chunk)
        const percent = Math.floor(received / installer.bytes * 100)
        if (percent !== shown) onProgress(shown = percent)
        done(null, chunk)
      },
    })
    const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>)
    await pipeline(body, meter, createWriteStream(path), { signal })
  } catch (error) {
    throw new ExtensionFailure('download', (error as Error).message)
  }
  if (received !== installer.bytes) throw new ExtensionFailure('download', `${String(received)} of ${String(installer.bytes)} bytes`)
  if (hash.digest('hex') !== installer.sha256) throw new ExtensionFailure('checksum')
}
