import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import AudioRuntime, { encodeWav16 } from '@eddym06/traceagent-audio'
import type { AudioAnalysisSpec } from '@eddym06/traceagent-audio'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import * as Local from '../src/index.ts'
import {
  CommandNotFoundError, decodeSource, ffmpegDecode, LocalAudioAnalysisProvider, LocalAudioTranscriptionProvider, probeFacts,
  subprocessRunner, whisperTranscribe,
} from '../src/index.ts'
import type { CommandRunner, LocalSettings } from '../src/index.ts'
import { concat, mono, RATE, signal, sine, wav } from './signals.ts'

const SETTINGS: LocalSettings = {
  ffmpegCommand: ['ffmpeg'], whisperCommand: ['whisper-cli'], whisperModel: '', commandTimeoutMs: 30_000, graceMs: 500,
  toneShare: 0.5, noiseFlatness: 0.35, speechShare: 0.6, speechModulationDb: 3,
}
const SPEC: AudioAnalysisSpec = { maxDurationMs: 60_000, silenceThresholdDb: -60, clipLevel: 0.999, frameMs: 50, maxEvents: 20 }
const TONE = wav(mono(concat(new Float32Array(RATE / 4), signal(0.5, sine(440, 0.5)))))

const BANNER = 'Input #0, mp3, from \'x\':\n  Duration: 00:00:00.75, start: 0\n  Stream #0:0: Audio: mp3 (mp3float), 48000 Hz, mono, fltp\n'

/** A fake ffmpeg that copies a WAV given as the "compressed" input to the output path. */
const fakeFfmpeg = (stderr = BANNER, output?: Uint8Array): CommandRunner => async (argv) => {
  const input = argv[argv.indexOf('-i') + 1] as string
  await writeFile(argv[argv.length - 1] as string, output ?? await readFile(input))
  return { exitCode: 0, stdout: '', stderr }
}

const fail = (error: Error): CommandRunner => () => Promise.reject(error)

describe('probeFacts', () => {
  it('reads the container, codec, and duration from the banner', () => {
    expect(probeFacts(BANNER)).toEqual({ container: 'mp3', codec: 'mp3', durationMs: 750 })
    expect(probeFacts('Duration: 01:02:03.5,')).toEqual({ durationMs: 3_723_500 })
    expect(probeFacts('')).toEqual({})
  })
})

describe('ffmpegDecode', () => {
  it('decodes through ffmpeg and reports its facts', async () => {
    const result = await ffmpegDecode(fakeFfmpeg(), ['ffmpeg'], TONE, 'clip.MP3', 60_000)
    expect(result).toMatchObject({ container: 'mp3', codec: 'mp3', durationMs: 750, truncated: false })
    expect(result.pcm.channels[0]).toHaveLength(RATE * 0.75)
  })

  it('falls back to the extension and the decoded length when the banner names nothing', async () => {
    const result = await ffmpegDecode(fakeFfmpeg(''), ['ffmpeg'], TONE, 'noext', 500)
    expect(result).toMatchObject({ container: 'bin', codec: 'pcm_s16le', durationMs: 750, truncated: true })
  })

  it('says what failed', async () => {
    await expect(ffmpegDecode(() => Promise.resolve({ exitCode: 1, stdout: '', stderr: 'a\n\nb: Invalid data\n' }), ['ffmpeg'], TONE, 'a.ogg', 1))
      .rejects.toMatchObject({ code: 'AUDIO_DECODER_FAILED', message: 'ffmpeg could not decode a.ogg: a | b: Invalid data' })
    await expect(ffmpegDecode(() => Promise.resolve({ exitCode: 1, stdout: '', stderr: '' }), ['ffmpeg'], TONE, 'a.ogg', 1))
      .rejects.toThrow(/it printed nothing/)
    await expect(ffmpegDecode(fail(new CommandNotFoundError('no')), ['my-ffmpeg'], TONE, 'a.ogg', 1))
      .rejects.toMatchObject({ code: 'AUDIO_DECODER_UNAVAILABLE' })
    await expect(ffmpegDecode(fail(new CommandNotFoundError('no')), ['my-ffmpeg'], TONE, 'a.ogg', 1)).rejects.toThrow(/"my-ffmpeg"/)
    const other = new Error('boom')
    await expect(ffmpegDecode(fail(other), ['ffmpeg'], TONE, 'a.ogg', 1)).rejects.toBe(other)
    const aborted = AbortSignal.abort()
    await expect(ffmpegDecode(fail(new Error('stop')), ['ffmpeg'], TONE, 'a.ogg', 1, aborted)).rejects.toMatchObject({ code: 'AUDIO_ABORTED' })
  })
})

/** A fake whisper.cpp that writes the given JSON next to the `-of` base. */
const fakeWhisper = (json: string | undefined, seen?: string[][]): CommandRunner => async (argv) => {
  seen?.push([...argv])
  if (json !== undefined) await writeFile(`${argv[argv.indexOf('-of') + 1] as string}.json`, json)
  return { exitCode: 0, stdout: '', stderr: '' }
}

describe('whisperTranscribe', () => {
  const pcm = mono(signal(0.1, sine(440, 0.5)))

  it('turns whisper JSON into segments and passes the language', async () => {
    const seen: string[][] = []
    const json = JSON.stringify({
      result: { language: 'es' },
      transcription: [{ offsets: { from: 0, to: 1200 }, text: ' Hola ' }, { text: '  ' }, {}, { text: 'mundo' }],
    })
    const result = await whisperTranscribe(fakeWhisper(json, seen), ['whisper-cli'], 'model.bin', pcm, 'es')
    expect(result).toEqual({ language: 'es', segments: [{ startMs: 0, endMs: 1200, text: 'Hola' }, { startMs: 0, endMs: 0, text: 'mundo' }] })
    expect(seen[0]).toEqual(expect.arrayContaining(['-m', 'model.bin', '-l', 'es', '-oj', '-np']))
  })

  it('asks for detection and reports no language when whisper names none', async () => {
    const seen: string[][] = []
    expect(await whisperTranscribe(fakeWhisper('{}', seen), ['w'], 'm', pcm, undefined)).toEqual({ segments: [] })
    expect(seen[0]).toEqual(expect.arrayContaining(['-l', 'auto']))
    expect(await whisperTranscribe(fakeWhisper('{}'), ['w'], 'm', pcm, 'fr')).toEqual({ language: 'fr', segments: [] })
  })

  it('reports a failed run, missing output, and a missing program', async () => {
    await expect(whisperTranscribe(() => Promise.resolve({ exitCode: 2, stdout: '', stderr: 'no model' }), ['w'], 'm', pcm, undefined))
      .rejects.toMatchObject({ code: 'AUDIO_TRANSCRIPTION_FAILED', message: 'whisper.cpp failed: no model' })
    await expect(whisperTranscribe(fakeWhisper(undefined), ['w'], 'm', pcm, undefined)).rejects.toMatchObject({ code: 'AUDIO_TRANSCRIPTION_FAILED' })
    await expect(whisperTranscribe(fakeWhisper('{'), ['w'], 'm', pcm, undefined)).rejects.toThrow(/no readable JSON/)
    await expect(whisperTranscribe(fail(new CommandNotFoundError('x')), ['w'], 'm', pcm, undefined)).rejects.toMatchObject({ code: 'AUDIO_DECODER_UNAVAILABLE' })
  })

  it('names a non-Error parse failure', async () => {
    const original = JSON.parse
    JSON.parse = () => {
      throw 'bad'
    }
    try {
      await expect(whisperTranscribe(fakeWhisper('{}'), ['w'], 'm', pcm, undefined)).rejects.toThrow(/no readable JSON: bad/)
    } finally {
      JSON.parse = original
    }
  })
})

describe('decodeSource', () => {
  it('cuts decoded samples to maxDurationMs', async () => {
    const result = await decodeSource(fakeFfmpeg(), SETTINGS, { kind: 'pcm', pcm: mono(new Float32Array(RATE)), label: 'tab' }, 250)
    expect(result.metadata).toEqual({ container: 'pcm', sampleRate: RATE, channels: 1, durationMs: 1000, analysedMs: 250, truncated: true })
    const empty = await decodeSource(fakeFfmpeg(), SETTINGS, { kind: 'pcm', pcm: { sampleRate: RATE, channels: [] }, label: 'none' }, 250)
    expect(empty.metadata).toMatchObject({ channels: 0, durationMs: 0, truncated: false })
  })

  it('decodes WAV itself, other WAV codecs and other files through ffmpeg, and keeps damage an error', async () => {
    const own = await decodeSource(fail(new Error('unused')), SETTINGS, { kind: 'bytes', bytes: TONE, name: 'a.wav' }, 60_000)
    expect(own.metadata).toEqual({ container: 'wav', codec: 'pcm_s16le', sampleRate: RATE, channels: 1, durationMs: 750, analysedMs: 750, truncated: false })
    const alaw = wav(mono(new Float32Array(10), 8000), { tag: 6, bits: 8 })
    const viaFfmpeg = await decodeSource(fakeFfmpeg(BANNER, TONE), SETTINGS, { kind: 'bytes', bytes: alaw, name: 'a.wav' }, 60_000)
    expect(viaFfmpeg.metadata.container).toBe('mp3')
    const mp3 = await decodeSource(fakeFfmpeg(BANNER, TONE), SETTINGS, { kind: 'bytes', bytes: Uint8Array.from([0xff, 0xfb, 0x90]), name: 'a.mp3' }, 60_000)
    expect(mp3.metadata.codec).toBe('mp3')
    await expect(decodeSource(fail(new Error('unused')), SETTINGS, { kind: 'bytes', bytes: TONE.slice(0, 20), name: 'a.wav' }, 1))
      .rejects.toMatchObject({ code: 'AUDIO_INVALID_FILE' })
  })
})

describe('providers', () => {
  it('inspects and segments a file', async () => {
    const provider = new LocalAudioAnalysisProvider(fail(new Error('unused')), SETTINGS)
    expect(provider.available()).toBe(true)
    const source = { kind: 'bytes', bytes: TONE, name: 'tone.wav' } as const
    const inspection = await provider.inspect(source, SPEC)
    expect(inspection.metrics.leadingSilenceMs).toBe(250)
    expect(inspection.metrics.dominantHz).toBeCloseTo(440, 0)
    const events = await provider.detectEvents(source, { ...SPEC, maxEvents: 1 })
    expect(events.total).toBe(2)
    expect(events.events).toEqual([expect.objectContaining({ kind: 'silence', startMs: 0, endMs: 250 })])
  })

  it('transcribes when a model is configured', async () => {
    expect(new LocalAudioTranscriptionProvider(fakeWhisper('{}'), SETTINGS).available()).toBe(false)
    const provider = new LocalAudioTranscriptionProvider(fakeWhisper(JSON.stringify({
      transcription: [{ offsets: { from: 0, to: 500 }, text: 'one' }, { offsets: { from: 500, to: 900 }, text: 'two' }],
    })), { ...SETTINGS, whisperModel: 'model.bin' })
    expect(provider.available()).toBe(true)
    expect(await provider.transcribe({ kind: 'bytes', bytes: TONE, name: 'a.wav' }, { maxDurationMs: 500, maxTranscriptChars: 100 })).toEqual({
      provider: 'local', segments: [{ startMs: 0, endMs: 500, text: 'one' }, { startMs: 500, endMs: 900, text: 'two' }], text: 'one two', truncated: true,
    })
    const named = new LocalAudioTranscriptionProvider(fakeWhisper('{"result":{"language":"en"}}'), { ...SETTINGS, whisperModel: 'm' })
    expect((await named.transcribe({ kind: 'bytes', bytes: TONE, name: 'a.wav' }, { maxDurationMs: 5000, maxTranscriptChars: 100 })).language).toBe('en')
  })
})

describe('subprocessRunner and the plugin', () => {
  async function context(): Promise<Context> {
    const ctx = new Context()
    await ctx.plugin(LocalSubprocessRuntime)
    await ctx.plugin(AudioRuntime)
    return ctx
  }

  it('runs a program and collects its output', async () => {
    const ctx = await context()
    const run = subprocessRunner(ctx, SETTINGS)
    const outcome = await run([process.execPath, '-e', 'process.stdout.write("out"); process.stderr.write("err"); process.exit(3)'], process.cwd())
    expect(outcome).toEqual({ exitCode: 3, stdout: 'out', stderr: 'err' })
    const withSignal = await run([process.execPath, '-e', ''], process.cwd(), new AbortController().signal)
    expect(withSignal.exitCode).toBe(0)
  })

  it('reports a missing program, a timeout, and a cancel', async () => {
    const ctx = await context()
    await expect(subprocessRunner(ctx, SETTINGS)(['ta-no-such-program-xyz'], process.cwd())).rejects.toBeInstanceOf(CommandNotFoundError)
    await expect(subprocessRunner(ctx, SETTINGS)([], process.cwd())).rejects.toBeInstanceOf(CommandNotFoundError)
    const slow = [process.execPath, '-e', 'setTimeout(() => {}, 20000)']
    await expect(subprocessRunner(ctx, { ...SETTINGS, commandTimeoutMs: 200 })(slow, process.cwd())).rejects.toMatchObject({ code: 'AUDIO_DECODER_FAILED' })
    const controller = new AbortController()
    const pending = subprocessRunner(ctx, SETTINGS)(slow, process.cwd(), controller.signal)
    setTimeout(() => {
      controller.abort()
    }, 200)
    await expect(pending).rejects.toMatchObject({ code: 'AUDIO_ABORTED' })
  })

  it('registers both providers and analyses a WAV through ctx.audio', async () => {
    const ctx = await context()
    await ctx.plugin(Local, {})
    const inspection = await ctx.audio.inspect({ kind: 'bytes', bytes: TONE, name: 'a.wav' }, SPEC)
    expect(inspection.metadata.container).toBe('wav')
    expect(ctx.audio.canTranscribe()).toBe(false)
  })
})

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    // No ffmpeg on this machine: the real decode test below skips.
    return false
  }
})()

describe.skipIf(!hasFfmpeg)('real ffmpeg', () => {
  it('decodes a FLAC file it encoded from a 440 Hz WAV', async () => {
    const ctx = new Context()
    await ctx.plugin(LocalSubprocessRuntime)
    await ctx.plugin(AudioRuntime)
    await ctx.plugin(Local, {})
    const source = encodeWav16(mono(signal(1, sine(440, 0.5))))
    const flac = await Local.withTempDir(async (dir) => {
      await writeFile(`${dir}/in.wav`, source)
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', `${dir}/in.wav`, `${dir}/out.flac`])
      return new Uint8Array(await readFile(`${dir}/out.flac`))
    })
    const inspection = await ctx.audio.inspect({ kind: 'bytes', bytes: flac, name: 'tone.flac' }, SPEC)
    expect(inspection.metadata).toMatchObject({ container: 'flac', codec: 'flac', sampleRate: RATE, channels: 1 })
    expect(inspection.metadata.durationMs).toBeCloseTo(1000, -1)
    expect(inspection.metrics.dominantHz).toBeCloseTo(440, 0)
    expect(inspection.metrics.rmsDb).toBeCloseTo(-9.03, 1)
  })
})
