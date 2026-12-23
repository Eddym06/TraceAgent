/** Serves a folder on this machine for a project that is only files. */

import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join } from 'node:path'
import { pipeline } from 'node:stream'

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm',
}

/** A running file server. */
export interface StaticServer {
  /** Address without a trailing slash. */
  readonly origin: string
  close(): Promise<void>
}

/** File a request path names, or undefined when it leaves the folder or is hidden. */
async function fileOf(root: string, url: string): Promise<string | undefined> {
  let parts: string[]
  try {
    parts = decodeURIComponent(new URL(url, 'http://localhost').pathname).split(/[\\/]/).filter(part => part !== '')
  } catch {
    // Neither a malformed escape nor a malformed address names a file.
    return undefined
  }
  if (parts.some(part => part.startsWith('.') || part.includes(':') || part.includes('\0'))) return undefined
  const path = join(root, ...parts)
  const info = await stat(path).catch(() => undefined)
  if (info?.isDirectory() !== true) return info === undefined ? undefined : path
  const index = join(path, 'index.html')
  return await stat(index).then(() => index, () => undefined)
}

/**
 * Serve a folder on a free local port.
 * @param root - folder whose files are served; hidden files are not.
 * @returns the running server.
 */
export async function serveFolder(root: string): Promise<StaticServer> {
  const server = createServer((request, response) => {
    void fileOf(root, request.url as string).then((path) => {
      if (path === undefined) {
        response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found')
        return
      }
      response.writeHead(200, { 'content-type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' })
      pipeline(createReadStream(path), response, () => {
        // The browser closing the page ends a transfer early; there is nobody left to tell.
      })
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    async close() {
      const closed = new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      server.closeAllConnections()
      await closed
    },
  }
}
