import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { serveFolder } from '../src/static-server.ts'
import type { StaticServer } from '../src/static-server.ts'

let root: string
let server: StaticServer

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ta-static-'))
  await mkdir(join(root, 'about us'))
  await mkdir(join(root, 'empty'))
  await writeFile(join(root, 'index.html'), '<h1>Home</h1>')
  await writeFile(join(root, 'about us/index.html'), '<h1>About</h1>')
  await writeFile(join(root, 'data.bin'), 'bytes')
  await writeFile(join(root, '.env'), 'SECRET=1')
  server = await serveFolder(root)
})

afterAll(async () => {
  await server.close()
  await rm(root, { recursive: true, force: true })
})

/** Ask for a path as written; `fetch` would tidy it up first. */
function ask(path: string): Promise<{ status: number | undefined; type: string | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    const { hostname, port } = new URL(server.origin)
    request({ hostname, port, path }, (response) => {
      let body = ''
      response.setEncoding('utf8').on('data', (chunk: string) => { body += chunk })
        .on('end', () => { resolve({ status: response.statusCode, type: response.headers['content-type'], body }) })
    }).on('error', reject).end()
  })
}

describe('serveFolder', () => {
  it('serves files and the index page of folders', async () => {
    expect(await ask('/')).toEqual({ status: 200, type: 'text/html; charset=utf-8', body: '<h1>Home</h1>' })
    expect((await ask('/about%20us/?tab=1')).body).toBe('<h1>About</h1>')
    expect(await ask('/data.bin')).toEqual({ status: 200, type: 'application/octet-stream', body: 'bytes' })
  })

  it.each([
    '/missing.html', '/empty/', '/.env', '/%2e%2e/secret', '/..%5c..%5csecret', '/%E0%A4%A', '/index.html%00', '/index.html::$DATA',
  ])('does not serve %s', async (path) => {
    expect(await ask(path)).toMatchObject({ status: 404, body: 'Not found' })
  })

  it('closes with a transfer under way', async () => {
    await writeFile(join(root, 'large.bin'), Buffer.alloc(32 * 1024 * 1024))
    const second = await serveFolder(root)
    await new Promise<void>((resolve, reject) => {
      const { hostname, port } = new URL(second.origin)
      request({ hostname, port, path: '/large.bin' }, (response) => {
        response.on('error', () => {
          // The server cuts the transfer, which is what this test is about.
        })
        response.once('data', () => { second.close().then(resolve, reject) })
      }).on('error', reject).end()
    })
    await expect(fetch(second.origin)).rejects.toThrow()
  })
})
