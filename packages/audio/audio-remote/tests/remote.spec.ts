import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import AudioRuntime from '@eddym06/traceagent-audio'
import type { AudioSource } from '@eddym06/traceagent-audio'
import * as Remote from '../src/index.ts'
import { RemoteAudioTranscriptionProvider, transcriptOf, uploadOf } from '../src/index.ts'
import type { RemoteSettings } from '../src/index.ts'

interface Seen {
  readonly url: string | undefined
  readonly authorization: string | undefined
  readonly fields: Map<string, string>
  readonly fileName: string | undefined
}

const servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise(resolve => server.close(resolve))
})

async function endpoint(answer: (seen: Seen, res: ServerResponse) => void): Promise<{ url: string; seen: Seen[] }> {
  const seen: Seen[] = []
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      void (async () => {
        const form = await new Request('http://local/', { method: 'POST', headers: { 'content-type': req.headers['content-type'] ?? '' }, body: Buffer.concat(chunks) }).formData()
        const fields = new Map<string, string>()
        let fileName: string | undefined
        form.forEach((value, key) => {
          if (typeof value === 'string') fields.set(key, value)
          else fileName = value.name
        })
        const entry = { url: req.url, authorization: req.headers.authorization, fields, fileName }
        seen.push(entry)
        answer(entry, res)
      })()
    })
  })
  servers.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1/`, seen }
}

const settings = (baseUrl: string, over: Partial<RemoteSettings> = {}): RemoteSettings => ({
  apiKey: 'test-key', baseUrl, model: 'whisper-1', maxUploadBytes: 1_000_000, requestTimeoutMs: 5000, ...over,
})
const FILE: AudioSource = { kind: 'bytes', bytes: new Uint8Array([1, 2, 3]), name: 'notes/voice.m4a' }
const SPEC = { maxDurationMs: 60_000, maxTranscriptChars: 1000 }
const json = (body: unknown) => (_seen: Seen, res: ServerResponse): void => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

describe('uploadOf', () => {
  it('sends a file as it is and decoded samples as WAV cut to maxDurationMs', () => {
    expect(uploadOf(FILE, 10)).toEqual({ bytes: FILE.bytes, name: 'voice.m4a', truncated: false })
    const pcm = uploadOf({ kind: 'pcm', pcm: { sampleRate: 1000, channels: [new Float32Array(2000)] }, label: 'tab' }, 1000)
    expect(pcm).toMatchObject({ name: 'clip.wav', truncated: true })
    expect(pcm.bytes).toHaveLength(44 + 2000)
    expect(uploadOf({ kind: 'pcm', pcm: { sampleRate: 1000, channels: [] }, label: 'none' }, 1000)).toMatchObject({ truncated: false })
  })
})

describe('transcriptOf', () => {
  it('maps segments to milliseconds and log probability to confidence', () => {
    expect(transcriptOf('remote', {
      language: 'spanish',
      segments: [{ start: 0, end: 1.25, text: ' Hola ', avg_logprob: -0.1 }, { text: ' ' }, { start: 1.25, end: 2, text: 'mundo', avg_logprob: 1 }, {}, { text: 'fin' }],
    }, true)).toEqual({
      provider: 'remote',
      language: 'spanish',
      segments: [{ startMs: 0, endMs: 1250, text: 'Hola', confidence: Math.exp(-0.1) }, { startMs: 1250, endMs: 2000, text: 'mundo', confidence: 1 }, { startMs: 0, endMs: 0, text: 'fin' }],
      text: 'Hola mundo fin',
      truncated: true,
    })
  })

  it('falls back to the whole text, and to nothing', () => {
    expect(transcriptOf('remote', { text: ' hello ' }, false).segments).toEqual([{ startMs: 0, endMs: 0, text: 'hello' }])
    expect(transcriptOf('remote', {}, false)).toEqual({ provider: 'remote', segments: [], text: '', truncated: false })
  })
})

describe('RemoteAudioTranscriptionProvider', () => {
  it('posts the file with the model, the format, and the language, and reads the answer', async () => {
    const { url, seen } = await endpoint(json({ language: 'english', segments: [{ start: 0, end: 1, text: 'hi' }] }))
    const provider = new RemoteAudioTranscriptionProvider(settings(url))
    expect(provider.available()).toBe(true)
    const transcript = await provider.transcribe(FILE, { ...SPEC, language: 'en' }, new AbortController().signal)
    expect(transcript).toEqual({ provider: 'remote', language: 'english', segments: [{ startMs: 0, endMs: 1000, text: 'hi' }], text: 'hi', truncated: false })
    expect(seen[0]).toMatchObject({ url: '/v1/audio/transcriptions', authorization: 'Bearer test-key', fileName: 'voice.m4a' })
    expect(Object.fromEntries(seen[0]?.fields ?? [])).toEqual({
      'model': 'whisper-1', 'response_format': 'verbose_json', 'timestamp_granularities[]': 'segment', 'language': 'en',
    })
    await provider.transcribe(FILE, SPEC)
    expect(seen[1]?.fields.has('language')).toBe(false)
  })

  it('is unavailable without a key and refuses uploads over maxUploadBytes', async () => {
    expect(new RemoteAudioTranscriptionProvider(settings('http://x', { apiKey: '' })).available()).toBe(false)
    await expect(new RemoteAudioTranscriptionProvider(settings('http://x', { maxUploadBytes: 2 })).transcribe(FILE, SPEC))
      .rejects.toMatchObject({ code: 'AUDIO_TRANSCRIPTION_FAILED' })
  })

  it('reports HTTP errors, bad JSON, network failures, timeouts, and cancels', async () => {
    const refused = await endpoint((_seen, res) => {
      res.writeHead(401)
      res.end('{"error":"bad key"}')
    })
    await expect(new RemoteAudioTranscriptionProvider(settings(refused.url)).transcribe(FILE, SPEC)).rejects.toThrow('HTTP 401: {"error":"bad key"}')
    const garbled = await endpoint((_seen, res) => {
      res.writeHead(200)
      res.end('not json')
    })
    await expect(new RemoteAudioTranscriptionProvider(settings(garbled.url)).transcribe(FILE, SPEC)).rejects.toThrow('did not answer with JSON')
    await expect(new RemoteAudioTranscriptionProvider(settings('http://127.0.0.1:1/v1')).transcribe(FILE, SPEC)).rejects.toThrow(/request failed/)
    const slow = await endpoint(() => undefined)
    const hurried = new RemoteAudioTranscriptionProvider(settings(slow.url, { requestTimeoutMs: 200 }))
    await expect(hurried.transcribe(FILE, SPEC)).rejects.toThrow(/took longer than 200 ms/)
    const controller = new AbortController()
    const pending = new RemoteAudioTranscriptionProvider(settings(slow.url)).transcribe(FILE, SPEC, controller.signal)
    setTimeout(() => {
      controller.abort()
    }, 100)
    await expect(pending).rejects.toMatchObject({ code: 'AUDIO_ABORTED' })
  })

  it('names a non-Error network failure', async () => {
    const original = globalThis.fetch
    const odd = Object.assign(Object.create(null) as object, { toString: () => 'odd' })
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the branch under test reports a rejection that is not an Error
    globalThis.fetch = () => Promise.reject(odd)
    try {
      await expect(new RemoteAudioTranscriptionProvider(settings('http://x')).transcribe(FILE, SPEC)).rejects.toThrow('request failed: odd')
    } finally {
      globalThis.fetch = original
    }
  })
})

describe('plugin', () => {
  it('registers with the configured key or the launch environment key', async () => {
    const ctx = new Context()
    await ctx.plugin(AudioRuntime)
    await ctx.plugin(Remote, { apiKey: 'k' })
    expect(ctx.audio.canTranscribe()).toBe(true)
    const saved = process.env.OPENAI_API_KEY
    delete process.env.OPENAI_API_KEY
    try {
      const bare = new Context()
      await bare.plugin(AudioRuntime)
      await bare.plugin(Remote, {})
      expect(bare.audio.canTranscribe()).toBe(false)
    } finally {
      if (saved !== undefined) process.env.OPENAI_API_KEY = saved
    }
  })
})
