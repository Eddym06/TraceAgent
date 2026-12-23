import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import AudioRuntime, { encodeWav16 } from '@eddym06/traceagent-audio'
import type { AudioEvents, PcmAudio, Transcript } from '@eddym06/traceagent-audio'
import * as AudioLocal from '@eddym06/traceagent-audio-local'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import { ToolCallId } from '@eddym06/traceagent-llm'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import * as ToolAudio from '../src/index.ts'
import {
  ClipStore, decodeFloat32, eventLine, eventLines, formatDb, formatMs, jsonSafe, listenText, resolveListenMs, transcriptLines,
  validateTranscribeArgs,
} from '../src/index.ts'
import type { AudioPage, AudioToolValue, PageCapture, Settings } from '../src/index.ts'

const RATE = 48000
const tone = (seconds: number, hz: number, amplitude: number, rate = RATE): Float32Array =>
  Float32Array.from({ length: Math.round(seconds * rate) }, (_, index) => amplitude * Math.sin(2 * Math.PI * hz * index / rate))
const mono = (samples: Float32Array, rate = RATE): PcmAudio => ({ sampleRate: rate, channels: [samples] })
const base64 = (samples: Float32Array): string => Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString('base64')

const SETTINGS = ToolAudio.Config({}) as Settings

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function project(files: Record<string, Uint8Array | string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-tool-audio-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) await writeFile(join(root, path), content)
  return root
}

async function setup(root: string, config: ToolAudio.Config = {}, browser?: unknown): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(AudioRuntime)
  await ctx.plugin(AudioLocal, {})
  if (browser !== undefined) ctx.provide('browser', browser as never)
  await ctx.plugin(ToolAudio, config)
  return ctx
}

let counter = 0
interface CallResult {
  isError: boolean
  text: string
  value?: AudioToolValue
}

async function call(ctx: Context, name: string, args: unknown, sessionId?: string): Promise<CallResult> {
  const result = await ctx.tools.execute({
    callId: ToolCallId(`audio-${String(++counter)}`), name, arguments: args, signal: new AbortController().signal,
    ...sessionId === undefined ? {} : { agent: { session: { id: sessionId, header: {} } } as never },
  })
  const text = result.content.map(block => (block.type === 'text' ? block.text : '')).join('')
  const value = result.value as unknown as AudioToolValue | undefined
  return { isError: result.isError, text, ...value === undefined ? {} : { value } }
}

const TONE_WAV = encodeWav16(mono(Float32Array.from([...new Float32Array(RATE / 4), ...tone(0.5, 440, 0.5)])))

describe('format helpers', () => {
  it('formats durations and levels', () => {
    expect(formatMs(250.4)).toBe('250 ms')
    expect(formatMs(1250)).toBe('1.25 s')
    expect(formatMs(2000)).toBe('2 s')
    expect(formatDb(-9.0309)).toBe('-9.0 dBFS')
    expect(formatDb(-Infinity)).toBe('-∞ dBFS')
  })

  it('writes event lines and counts the ones left out', () => {
    expect(eventLine({ kind: 'tone', startMs: 0, endMs: 500, levelDb: -9, frequencyHz: 440, clipped: true })).toBe('0 ms–500 ms tone 440.0 Hz, -9.0 dBFS, clipped')
    expect(eventLine({ kind: 'tone', startMs: 0, endMs: 500, levelDb: -9, clipped: false })).toBe('0 ms–500 ms tone, -9.0 dBFS')
    expect(eventLine({ kind: 'silence', startMs: 0, endMs: 1500, levelDb: -Infinity, clipped: false })).toBe('0 ms–1.5 s silence')
    const events: AudioEvents = {
      metadata: { container: 'pcm', sampleRate: 1, channels: 1, durationMs: 0, analysedMs: 0, truncated: false },
      events: [{ kind: 'noise', startMs: 0, endMs: 10, levelDb: -20, clipped: false }],
      total: 3,
    }
    expect(eventLines(events)).toEqual(['0 ms–10 ms noise, -20.0 dBFS', '… and 2 more segments (maxEvents)'])
    expect(eventLines({ ...events, total: 2 })[1]).toBe('… and 1 more segment (maxEvents)')
  })

  it('writes transcripts', () => {
    const transcript: Transcript = { provider: 'local', language: 'es', segments: [{ startMs: 0, endMs: 1200, text: 'Hola' }], text: 'Hola', truncated: true }
    expect(transcriptLines(transcript)).toEqual(['Transcript (local, es):', '[0 ms–1.2 s] Hola', '(cut at maxDurationMs or maxTranscriptChars)'])
    expect(transcriptLines({ provider: 'remote', segments: [], text: '', truncated: false })).toEqual(['Transcript (remote):', '(no speech recognized)'])
    expect(transcriptLines({ ...transcript, truncated: false })).toHaveLength(2)
  })

  it('writes a headline without a codec', () => {
    expect(ToolAudio.headline('tab', { container: 'pcm', sampleRate: 8000, channels: 1, durationMs: 100, analysedMs: 100, truncated: false }))
      .toBe('tab: pcm, 8000 Hz, mono, 100 ms')
  })

  it('makes results JSON-safe', () => {
    expect(jsonSafe({ a: -Infinity, b: [1, Number.NaN], c: 'x', d: null })).toEqual({ a: null, b: [1, null], c: 'x', d: null })
  })
})

describe('argument checks', () => {
  it('validates the listen length and flags', () => {
    expect(resolveListenMs({}, SETTINGS)).toBe(3000)
    expect(resolveListenMs({ durationMs: 15000 }, SETTINGS)).toBe(15000)
    for (const durationMs of [99, 15001, 1.5]) expect(() => resolveListenMs({ durationMs }, SETTINGS)).toThrow(/maxListenMs/)
    expect(() => resolveListenMs({ transcribe: 'yes' as never }, SETTINGS)).toThrow('transcribe must be true or false')
    expect(() => resolveListenMs({ saveClip: 1 as never }, SETTINGS)).toThrow('saveClip must be true or false')
  })

  it('validates paths and languages', () => {
    expect(() => {
      validateTranscribeArgs({ path: ' ' })
    }).toThrow('path must name an audio file')
    expect(() => {
      validateTranscribeArgs({ path: 'a.wav', language: 'english' })
    }).toThrow(/language code/)
    expect(() => {
      validateTranscribeArgs({ path: 'a.wav', language: 'es' })
    }).not.toThrow()
  })

  it('decodes base64 float samples', () => {
    expect([...decodeFloat32(base64(Float32Array.from([0.5, -1])))]).toEqual([0.5, -1])
  })
})

describe('file tools', () => {
  it('registers the section and presents calls', async () => {
    const ctx = await setup(await project({}))
    const section = (await ctx.systemPrompt.assemble()).sections.find(entry => entry.name === 'tool:audio')
    expect(section?.text).toContain('audio_browser_listen records what the page open')
    const registered: { name: string; presentCall?: (args: unknown) => unknown }[] = []
    ToolAudio.apply({
      systemPrompt: { section: () => undefined, getSectionOrder: () => 0 },
      tools: { register: (tool: never) => registered.push(tool) },
      effect: () => () => undefined,
    } as never, SETTINGS)
    expect(registered.map(tool => tool.name)).toEqual(['audio_inspect', 'audio_events', 'audio_transcribe', 'audio_browser_listen'])
    expect(registered[0]?.presentCall?.({ path: 'a.wav' })).toEqual({ card: 'generic', title: 'audio_inspect: a.wav', kind: 'read' })
    expect(registered[3]?.presentCall?.({})).toEqual({ card: 'generic', title: 'audio_browser_listen: 3 s', kind: 'read' })
    expect(registered[3]?.presentCall?.({ durationMs: 500 })).toEqual({ card: 'generic', title: 'audio_browser_listen: 500 ms', kind: 'read' })
  })

  it('inspects a file', async () => {
    const ctx = await setup(await project({ 'tone.wav': TONE_WAV }))
    const result = await call(ctx, 'audio_inspect', { path: 'tone.wav' })
    expect(result.isError).toBe(false)
    const lines = result.text.split('\n')
    expect(lines[0]).toBe('tone.wav: wav, pcm_s16le, 48000 Hz, mono, 750 ms')
    expect(lines[1]).toMatch(/^Level: RMS -10\.8 dBFS, peak -6\.0 dBFS$/)
    expect(lines[2]).toBe('Silence: 250 ms at the start, 0 ms at the end, 33% of the frames')
    expect(lines[3]).toBe('Clipping: none')
    expect(lines[4]).toMatch(/^Dominant frequency: 44\d\.\d Hz$/)
    const data = JSON.parse(result.value?.json ?? '{}') as { metrics: { leadingSilenceMs: number } }
    expect(data.metrics.leadingSilenceMs).toBe(250)
  })

  it('reports silence, clipping, and truncation', async () => {
    const clipped = Float32Array.from({ length: RATE }, (_, index) => (index % 480 < 240 ? 1 : 0))
    const ctx = await setup(await project({ 'quiet.wav': encodeWav16(mono(new Float32Array(RATE))), 'loud.wav': encodeWav16(mono(clipped)) }), { maxDurationMs: 500, maxEvents: 2 })
    const quiet = await call(ctx, 'audio_inspect', { path: 'quiet.wav' })
    expect(quiet.text).toContain('Level: RMS -∞ dBFS, peak -∞ dBFS')
    expect(quiet.text).toContain('Dominant frequency: none (silence)')
    expect(quiet.text).toContain('Only the first 500 ms of 1 s were analysed (maxDurationMs).')
    expect(JSON.parse(quiet.value?.json ?? '{}')).toMatchObject({ metrics: { rmsDb: null } })
    const loud = await call(ctx, 'audio_inspect', { path: 'loud.wav' })
    expect(loud.text).toContain('Clipping: 50 runs (12000 samples), first at 0 ms, 10 ms')
    const single = encodeWav16(mono(Float32Array.from([0, 1, 0, 0])))
    const one = await setup(await project({ 'one.wav': single }))
    expect((await call(one, 'audio_inspect', { path: 'one.wav' })).text).toContain('Clipping: 1 run (1 samples), first at 0 ms')
  })

  it('lists events of a stereo file', async () => {
    const left = Float32Array.from([...new Float32Array(RATE / 4), ...tone(0.5, 440, 0.5)])
    const ctx = await setup(await project({ 'stereo.wav': encodeWav16({ sampleRate: RATE, channels: [left, left] }) }))
    const result = await call(ctx, 'audio_events', { path: 'stereo.wav' })
    expect(result.text.split('\n').slice(0, 2)).toEqual(['stereo.wav: wav, pcm_s16le, 48000 Hz, 2 channels, 750 ms', 'Segments:'])
    expect(result.text).toContain('0 ms–250 ms silence')
    expect(result.text).toMatch(/250 ms–750 ms tone 44\d\.\d Hz, -9\.0 dBFS/)
    const truncated = await setup(await project({ 'stereo.wav': encodeWav16({ sampleRate: RATE, channels: [left, left] }) }), { maxDurationMs: 300 })
    expect((await call(truncated, 'audio_events', { path: 'stereo.wav' })).text).toContain('Only the first 300 ms of 750 ms were analysed')
  })

  it('refuses missing files, folders, and files over maxFileBytes', async () => {
    const root = await project({ 'tone.wav': TONE_WAV })
    await mkdir(join(root, 'clips'))
    const ctx = await setup(root, { maxFileBytes: 1000 })
    expect(await call(ctx, 'audio_inspect', { path: 'nope.wav' })).toMatchObject({ isError: true, text: expect.stringContaining('nope.wav does not exist.') as unknown })
    expect((await call(ctx, 'audio_inspect', { path: 'clips' })).text).toContain('clips is a directory, not a file.')
    expect((await call(ctx, 'audio_inspect', { path: 'tone.wav' })).text).toContain('over the 1000-byte limit (maxFileBytes)')
    expect((await call(ctx, 'audio_events', { path: '' })).text).toContain('path must name an audio file')
    const stat = ctx.fs.stat.bind(ctx.fs)
    ctx.fs.stat = async (...args) => ({ ...await stat(...args), size: undefined }) as never
    expect((await call(ctx, 'audio_inspect', { path: 'tone.wav' })).isError).toBe(true)
  })

  it('keeps the message of any other provider failure', async () => {
    const ctx = await setup(await project({ 'note.wav': TONE_WAV }))
    ctx.audio.registerTranscriptionProvider({
      id: 'broken', available: () => true, transcribe: () => Promise.reject(new Error('the model file is damaged')),
    })
    expect((await call(ctx, 'audio_transcribe', { path: 'note.wav' })).text).toContain('the model file is damaged')
  })

  it('transcribes through the selected provider', async () => {
    const ctx = await setup(await project({ 'note.wav': TONE_WAV }), { maxTranscriptChars: 100 })
    const failed = await call(ctx, 'audio_transcribe', { path: 'note.wav' })
    expect(failed).toMatchObject({ isError: true })
    expect(failed.text).toContain('set `whisperModel` of the audio-local plugin')
    const seen: unknown[] = []
    ctx.audio.registerTranscriptionProvider({
      id: 'fake',
      available: () => true,
      transcribe: (_source, spec) => {
        seen.push(spec)
        return Promise.resolve({ provider: 'fake', language: 'en', segments: [{ startMs: 0, endMs: 750, text: 'hello' }], text: 'hello', truncated: false })
      },
    })
    const result = await call(ctx, 'audio_transcribe', { path: 'note.wav', language: 'EN' })
    expect(result.text).toBe('note.wav\nTranscript (fake, en):\n[0 ms–750 ms] hello')
    expect(seen).toEqual([{ maxDurationMs: 600_000, maxTranscriptChars: 100, language: 'en' }])
    expect(JSON.parse(result.value?.json ?? '{}')).toMatchObject({ text: 'hello' })
  })
})

/** A fake page whose tap answers with the given capture. */
function fakePage(answers: unknown[], url = 'http://localhost:5173/'): AudioPage & { scripts: string[]; closed: boolean } {
  const scripts: string[] = []
  return {
    scripts,
    closed: false,
    url: () => url,
    isClosed() {
      return this.closed
    },
    evaluate(expression: string) {
      scripts.push(expression)
      return answers.length === 0 ? new Promise(() => undefined) : Promise.resolve(answers.shift())
    },
  }
}

const capture = (samples: Float32Array, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  sampleRate: RATE, data: base64(samples), contexts: 1, running: 1, suspended: 0, media: 0, ...over,
})

const browserWith = (page: AudioPage | undefined, sessionId = 'default') => ({
  manager: { peek: (id: string) => (id === sessionId && page !== undefined ? { active: { page } } : id === 'empty' ? {} : undefined) },
})

describe('audio_browser_listen', () => {
  it('needs the browser and an open page', async () => {
    const root = await project({})
    expect((await call(await setup(root), 'audio_browser_listen', {})).text).toContain('needs the agent browser')
    const ctx = await setup(root, {}, browserWith(undefined))
    expect((await call(ctx, 'audio_browser_listen', {}, 'empty')).text).toContain('No page is open in the agent browser')
    const page = fakePage([])
    page.closed = true
    const closed = await setup(root, {}, browserWith(page))
    expect((await call(closed, 'audio_browser_listen', {})).text).toContain('No page is open')
    expect((await call(closed, 'audio_browser_listen', { durationMs: 50 })).text).toContain('maxListenMs')
  })

  it('reports sound with metrics and segments', async () => {
    const samples = Float32Array.from([...new Float32Array(RATE / 10), ...tone(0.4, 880, 0.25)])
    const page = fakePage([capture(samples, { contexts: 2, media: 1 })])
    const ctx = await setup(await project({}), {}, browserWith(page, 's1'))
    const result = await call(ctx, 'audio_browser_listen', { durationMs: 500 }, 's1')
    expect(result.isError).toBe(false)
    const lines = result.text.split('\n')
    expect(lines[0]).toBe('Listened to http://localhost:5173/ for 500 ms (2 audio contexts, 1 playing media element).')
    expect(lines[1]).toBe('Sound: yes, RMS -16.0 dBFS, peak -12.0 dBFS, from 100 ms to 500 ms.')
    expect(result.text).toMatch(/100 ms–500 ms tone 88\d\.\d Hz/)
    expect(page.scripts[0]).toBe('window.__taAudio ? window.__taAudio.capture(500) : null')
    expect(JSON.parse(result.value?.json ?? '{}')).toMatchObject({ url: 'http://localhost:5173/', durationMs: 500, contexts: 2 })
  })

  it('says when nothing sounded and why', async () => {
    const page = fakePage([capture(new Float32Array(RATE / 2), { contexts: 1, running: 0, suspended: 1 })])
    const ctx = await setup(await project({}), {}, browserWith(page))
    const result = await call(ctx, 'audio_browser_listen', { durationMs: 500 })
    expect(result.text.split('\n')).toEqual([
      'Listened to http://localhost:5173/ for 500 ms (1 audio context, 0 playing media elements).',
      'Sound: none; every frame stayed under -60 dBFS.',
      '1 audio context is suspended (autoplay policy): the page has not resumed it, usually because no click or key press has reached the page. Interact with the page, then listen again.',
    ])
    const untapped = await setup(await project({}), {}, browserWith(fakePage([null])))
    expect((await call(untapped, 'audio_browser_listen', { durationMs: 100 })).text).toContain('this page has no audio tap')
  })

  it('says when the page has no audio at all, and words plural suspended contexts', () => {
    const silent: PageCapture = { pcm: mono(new Float32Array(10)), contexts: 0, running: 0, suspended: 0, media: 0 }
    const metrics = {
      rmsDb: -Infinity, peakDb: -Infinity, leadingSilenceMs: 0, trailingSilenceMs: 0, silentShare: 1,
      clipping: { runs: 0, samples: 0, spans: [] }, bands: { subBass: 0, lowMid: 0, highMid: 0, high: 0 },
    }
    const events = { metadata: { container: 'pcm', sampleRate: 1, channels: 1, durationMs: 0, analysedMs: 0, truncated: false }, events: [], total: 0 }
    expect(listenText('u', 100, silent, { metrics, events, silenceThresholdDb: -60 }, [])).toContain('has not connected any Web Audio node')
    expect(listenText('u', 100, { ...silent, contexts: 2, suspended: 2 }, { metrics, events, silenceThresholdDb: -60 }, []))
      .toContain('2 audio contexts are suspended')
  })

  it('transcribes and saves clips, keeping maxSavedClips', async () => {
    const samples = tone(0.3, 440, 0.5)
    const page = fakePage([capture(samples), capture(samples), capture(samples)])
    const ctx = await setup(await project({}), { maxSavedClips: 1 }, browserWith(page))
    const unavailable = await call(ctx, 'audio_browser_listen', { durationMs: 300, transcribe: true, saveClip: true })
    expect(unavailable.text).toContain('Transcript: no transcription provider is configured.')
    const first = /Saved the recording to (\S+)/.exec(unavailable.text)?.[1] as string
    expect((await readFile(first)).subarray(0, 4).toString()).toBe('RIFF')
    ctx.audio.registerTranscriptionProvider({
      id: 'fake', available: () => true,
      transcribe: () => Promise.resolve({ provider: 'fake', segments: [{ startMs: 0, endMs: 300, text: 'beep' }], text: 'beep', truncated: false }),
    })
    const heard = await call(ctx, 'audio_browser_listen', { durationMs: 300, transcribe: true, saveClip: true })
    expect(heard.text).toContain('Transcript (fake):\n[0 ms–300 ms] beep')
    const second = /Saved the recording to (\S+)/.exec(heard.text)?.[1] as string
    expect(second).not.toBe(first)
    await expect(stat(first)).rejects.toThrow()
    expect(JSON.parse(heard.value?.json ?? '{}')).toMatchObject({ clip: second, transcript: { text: 'beep' } })
    const plain = await call(ctx, 'audio_browser_listen', { durationMs: 300 })
    expect(plain.text).not.toContain('Saved the recording')
    ctx.registry.delete(ToolAudio)
    await new Promise(resolve => setTimeout(resolve, 50))
    await expect(stat(second)).rejects.toThrow()
  })

  it('fails when the page does not answer in time or answers with something else', async () => {
    const ctx = await setup(await project({}), { listenGraceMs: 100 }, browserWith(fakePage([])))
    expect((await call(ctx, 'audio_browser_listen', { durationMs: 100 })).text).toContain('did not finish the audio capture within 200 ms')
    const odd = await setup(await project({}), {}, browserWith(fakePage([{ data: 1 }])))
    expect((await call(odd, 'audio_browser_listen', { durationMs: 100 })).text).toContain('did not return an audio capture')
    const scalar = await setup(await project({}), {}, browserWith(fakePage(['text'])))
    expect((await call(scalar, 'audio_browser_listen', { durationMs: 100 })).text).toContain('did not return an audio capture')
  })
})

describe('ClipStore', () => {
  it('disposes an unused store', async () => {
    const store = new ClipStore(2)
    await store.dispose()
    const file = await store.save({ pcm: mono(new Float32Array(4)), contexts: 0, running: 0, suspended: 0, media: 0 })
    expect(file).toMatch(/listen-1\.wav$/)
    await store.dispose()
    await expect(stat(file)).rejects.toThrow()
  })
})
