import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { downloadInstaller, findInstaller, type PublishedInstaller } from '../src/release.ts'
import { FakePublisher } from './stand-in.ts'

const signal = new AbortController().signal
let publisher: FakePublisher
let folder: string

beforeEach(async () => {
  publisher = await new FakePublisher().start()
  folder = await mkdtemp(join(tmpdir(), 'extension-release-'))
})

afterEach(async () => {
  await publisher.stop()
  await rm(folder, { recursive: true, force: true })
})

describe('findInstaller', () => {
  it('reads the installer, its version, and its checksum from the latest release', async () => {
    expect(await findInstaller(publisher.source, signal)).toEqual({
      name: 'Agent3D-Instalar-1.4.0.exe', version: '1.4.0', bytes: 300_000,
      url: `${publisher.source.downloads}v1/Agent3D-Instalar-1.4.0.exe`, sha256: publisher.digest?.slice('sha256:'.length),
    })
  })

  it.each([
    ['there is no release', { status: 404, body: '{"message":"Not Found"}' }],
    ['the release has no files', { status: 200, body: '{}' }],
    ['no file is an installer', { status: 200, body: '{"assets":[{"name":"Agent3D-Instalar-1.4.0.zip"}]}' }],
  ])('finds nothing when %s', async (_case, release) => {
    publisher.release = release
    expect(await findInstaller(publisher.source, signal)).toBeUndefined()
  })

  it('says that the versions could not be read when the page refuses or does not answer', async () => {
    publisher.release = { status: 403, body: '' }
    await expect(findInstaller(publisher.source, signal)).rejects.toMatchObject({ code: 'lookup', detail: 'HTTP 403' })
    await expect(findInstaller({ ...publisher.source, latest: 'http://127.0.0.1:1/' }, signal)).rejects.toMatchObject({ code: 'lookup' })
  })

  it.each([null, 'md5:00'])('refuses an installer published with the checksum %s', async (digest) => {
    publisher.digest = digest
    await expect(findInstaller(publisher.source, signal)).rejects.toMatchObject({
      code: 'lookup', message: expect.stringContaining('without a checksum') as string,
    })
  })

  it('refuses an installer whose address is outside the publisher\'s page', async () => {
    await expect(findInstaller({ ...publisher.source, downloads: 'https://other.test/' }, signal)).rejects.toMatchObject({ code: 'lookup' })
  })

  it('refuses an installer without an address or a size', async () => {
    const digest = publisher.digest
    publisher.release = { status: 200, body: JSON.stringify({ assets: [{ name: publisher.name, size: 1, digest }] }) }
    await expect(findInstaller(publisher.source, signal)).rejects.toMatchObject({ code: 'lookup' })
    publisher.release.body = JSON.stringify({ assets: [{ name: publisher.name, digest, browser_download_url: `${publisher.source.downloads}x` }] })
    await expect(findInstaller(publisher.source, signal)).rejects.toMatchObject({ code: 'lookup' })
  })
})

describe('downloadInstaller', () => {
  const published = async (): Promise<PublishedInstaller> => await findInstaller(publisher.source, signal) as PublishedInstaller

  it('writes the published file and tells its progress', async () => {
    await publisher.stop()
    // Large enough for many pieces within one percent.
    publisher = await new FakePublisher(20_000_000).start()
    const percents: number[] = []
    const file = join(folder, 'installer.exe')
    await downloadInstaller(await published(), file, signal, (percent) => { percents.push(percent) })
    expect((await readFile(file)).equals(publisher.file)).toBe(true)
    expect(percents.at(-1)).toBe(100)
    expect(percents).toEqual(Array.from({ length: percents.length }, (_value, index) => index + (percents[0] ?? 0)))
  })

  it.each([
    ['a file with another content', 'checksum', () => { publisher.digest = `sha256:${'0'.repeat(64)}` }],
    ['a shorter file', 'download', () => { publisher.size += 1 }],
    ['a longer file', 'download', () => { publisher.size -= 1 }],
    ['a file that is gone', 'download', () => { publisher.download = 'missing' }],
  ])('refuses %s', async (_case, code, change) => {
    change()
    await expect(downloadInstaller(await published(), join(folder, 'x'), signal, () => {})).rejects.toMatchObject({ name: 'ExtensionFailure', code })
  })
})
