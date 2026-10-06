/**
 * Authenticated GET/HEAD /api/file reads bounded file responses through
 * the composed filesystem provider. Paths and MIME types do not restrict access;
 * the connection service authenticates requests before this handler.
 * @module @eddym06/traceagent-api-session-controller/media-references
 */

import { isAbsolute } from 'node:path'
import type { Context } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-client-connection'
import type {} from '@eddym06/traceagent-attachment'
import type { SessionId } from '@eddym06/traceagent-session'
import { FsError, type FileSystem } from '@eddym06/traceagent-fs'
import mime from 'mime-types'

const BASE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  // HTML and SVG files may be opened directly on the authenticated API origin.
  'Content-Security-Policy': "sandbox; default-src 'none'",
}

async function serveFile(request: Request, fs: FileSystem, maxBytes: number): Promise<Response> {
  const fail = (status: number, text: string): Response =>
    new Response(request.method === 'HEAD' ? null : text, { status, headers: BASE_HEADERS })
  const path = new URL(request.url).searchParams.get('path')
  if (path === null || path.length === 0) return fail(400, 'missing path')
  if (path.includes('\0') || !isAbsolute(path)) return fail(400, 'absolute path required')
  try {
    const target = await fs.resolve(path, { signal: request.signal })
    const mediaType = mime.lookup(target.displayPath) || 'application/octet-stream'
    const headers: Record<string, string> = {
      ...BASE_HEADERS,
      'Content-Type': mediaType,
    }
    if (request.method === 'HEAD') {
      const info = await fs.stat(target, request.signal)
      if (info === undefined) return fail(404, 'not found')
      if (info.type !== 'file') return fail(403, 'not a regular file')
      if (info.size !== undefined) {
        if (info.size > maxBytes) return fail(413, 'file exceeds byte limit')
        headers['Content-Length'] = String(info.size)
      }
      return new Response(null, { headers })
    }
    const bytes = await fs.readBytes(target, request.signal, maxBytes)
    headers['Content-Length'] = String(bytes.byteLength)
    return new Response(bytes.slice(), { headers })
  } catch (error: unknown) {
    if (!(error instanceof FsError)) throw error
    const statuses: Partial<Record<FsError['code'], number>> = {
      FS_NOT_FOUND: 404,
      FS_NOT_REGULAR_FILE: 403,
      FS_PERMISSION_DENIED: 403,
      FS_SANDBOX_DENIED: 403,
      FS_TOO_LARGE: 413,
      FS_ABORTED: 499,
    }
    return fail(statuses[error.code] ?? 500, error.code)
  }
}

/**
 * File-display contribution. The connection service supplies authentication;
 * `ctx.fs` supplies the execution world's paths, reads, and access policy.
 */
export const SessionMediaReferences = {
  inject: ['connection', 'fs', 'attachments', 'sessionController'],
  apply(ctx: Context): void {
    const maxBytes = ctx.attachments.imageLimits.maxImageBytes
    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/file',
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: request => serveFile(request, ctx.fs, maxBytes),
    }), 'session-controller: /api/file')
    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/sessions/test-prompt',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const fail = (status: number, error: string) => Response.json({ error }, { status })
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return fail(400, 'gateway/bad-request')
        }
        if (typeof body !== 'object' || body === null) return fail(400, 'gateway/bad-request')
        const value = body as Record<string, unknown>
        if (typeof value.sessionId !== 'string' || value.sessionId.trim() === ''
          || typeof value.prompt !== 'string' || value.prompt.trim() === '') {
          return fail(400, 'gateway/bad-request')
        }
        try {
          const result = await ctx.sessionController.testPrompt({
            sessionId: value.sessionId as SessionId,
            prompt: value.prompt,
            ...(typeof value.timeoutMs === 'number' ? { timeoutMs: value.timeoutMs } : {}),
          }, request.signal)
          return Response.json(result)
        } catch (error: unknown) {
          const code = typeof error === 'object' && error !== null && 'code' in error
            && typeof error.code === 'string' ? error.code : undefined
          if (code === 'session/not-found') return fail(404, code)
          if (code === 'session/prompt-timeout') return fail(408, code)
          if (code === 'gateway/bad-request') return fail(400, code)
          if (code === 'gateway/cancelled' || request.signal.aborted) return fail(499, 'gateway/cancelled')
          return fail(500, 'gateway/internal')
        }
      },
    }), 'session-controller: /api/sessions/test-prompt')
  },
}
