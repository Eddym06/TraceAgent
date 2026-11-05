/**
 * `node:stream/promises` over readable-stream's own promises namespace.
 *
 * The point of the subpath is the settled answer, not the calls: harness code
 * awaits these two and acts on the rejection, so a pipeline that swallowed a
 * stage error would look like a completed transfer.
 */
import { describe, expect, it } from 'vitest'
import streamPromises from '../../src/node/builtin_modules/implemented/stream/promises.ts'
import { PassThrough, Readable } from '../../src/node/builtin_modules/implemented/stream.ts'

describe('pipeline', () => {
  it('settles once the writable has taken every chunk', async () => {
    const sink = new PassThrough()
    const received: string[] = []
    sink.on('data', (chunk: Buffer) => received.push(chunk.toString()))
    await streamPromises.pipeline(Readable.from(['ab', 'cd']), sink)
    expect(received.join('')).toBe('abcd')
  })

  it('rejects with the stage error instead of settling clean', async () => {
    const failing = new PassThrough()
    const pending = streamPromises.pipeline(Readable.from(['ab']), failing)
    failing.destroy(new Error('stage failed'))
    await expect(pending).rejects.toThrow('stage failed')
  })
})

describe('finished', () => {
  it('settles once the stream has closed', async () => {
    const stream = new PassThrough()
    const settled = streamPromises.finished(stream).then(() => 'settled')
    stream.resume()
    stream.end()
    await expect(settled).resolves.toBe('settled')
  })

  it('rejects when the stream errors', async () => {
    const stream = new PassThrough()
    const settled = streamPromises.finished(stream)
    stream.destroy(new Error('closed badly'))
    await expect(settled).rejects.toThrow('closed badly')
  })
})
