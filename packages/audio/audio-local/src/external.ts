/**
 * The two external programs the local provider can use: ffmpeg, which turns a compressed file into float WAV, and
 * whisper.cpp's command-line program, which transcribes a 16 kHz mono WAV file into JSON. Both run in a private
 * temporary folder that is removed when the call ends.
 * @module @eddym06/traceagent-audio-local/external
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AudioError, encodeWav16 } from '@eddym06/traceagent-audio'
import type { PcmAudio, TranscriptSegment } from '@eddym06/traceagent-audio'
import { decodeWav } from './wav.ts'
import type { DecodedWav } from './wav.ts'
import { mixDown, resample } from './dsp.ts'

/** Exit facts and collected output of one finished program. */
export interface CommandOutcome {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
}

/** Runs one program to completion; `argv[0]` is resolved on `PATH` when it is not a path. */
export type CommandRunner = (argv: readonly string[], cwd: string, signal?: AbortSignal) => Promise<CommandOutcome>

/** Thrown by a {@link CommandRunner} when `argv[0]` cannot be found. */
export class CommandNotFoundError extends Error {}

/**
 * Run `body` with a fresh temporary folder and remove the folder afterwards.
 * @param body - the work.
 * @returns what `body` returns.
 */
export async function withTempDir<T>(body: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'ta-audio-'))
  try {
    return await body(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** A file decoded by ffmpeg. */
export interface FfmpegDecoded extends DecodedWav {
  /** Container format ffmpeg detected. */
  readonly container: string
}

/**
 * Decode any format ffmpeg reads into samples, at most the first `maxDurationMs`.
 * @param run - the program runner.
 * @param command - ffmpeg's argv prefix.
 * @param bytes - the encoded file.
 * @param name - its file name, whose extension helps ffmpeg's probe.
 * @param maxDurationMs - most milliseconds decoded.
 * @param signal - cancellation.
 * @returns the samples and stream facts.
 * @throws {@link AudioError} `AUDIO_DECODER_UNAVAILABLE` when ffmpeg is missing, `AUDIO_DECODER_FAILED` when it fails.
 */
export async function ffmpegDecode(
  run: CommandRunner,
  command: readonly string[],
  bytes: Uint8Array,
  name: string,
  maxDurationMs: number,
  signal?: AbortSignal,
): Promise<FfmpegDecoded> {
  return await withTempDir(async (dir) => {
    const extension = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1] ?? 'bin'
    const input = join(dir, `input.${extension}`)
    const output = join(dir, 'output.wav')
    await writeFile(input, bytes)
    const outcome = await runOrExplain(run, [
      ...command, '-hide_banner', '-nostdin', '-y', '-i', input, '-t', (maxDurationMs / 1000).toFixed(3), '-vn', '-c:a', 'pcm_f32le', '-f', 'wav', output,
    ], dir, 'ffmpeg', 'AUDIO_DECODER_UNAVAILABLE', signal)
    if (outcome.exitCode !== 0) {
      throw new AudioError(`ffmpeg could not decode ${name}: ${lastLines(outcome.stderr)}`, 'AUDIO_DECODER_FAILED')
    }
    const decoded = decodeWav(new Uint8Array(await readFile(output)), maxDurationMs)
    const facts = probeFacts(outcome.stderr)
    const durationMs = facts.durationMs ?? decoded.durationMs
    return {
      ...decoded,
      container: facts.container ?? extension.toLowerCase(),
      codec: facts.codec ?? decoded.codec,
      durationMs,
      truncated: decoded.truncated || durationMs > maxDurationMs + 1,
    }
  })
}

/**
 * Container, codec, and duration from ffmpeg's input banner.
 * @param stderr - what ffmpeg printed.
 * @returns the facts it names.
 */
export function probeFacts(stderr: string): { container?: string; codec?: string; durationMs?: number } {
  const container = /Input #0, ([^,\s]+)/.exec(stderr)?.[1]
  const codec = /Stream #0:\d+[^:]*: Audio: ([^\s,(]+)/.exec(stderr)?.[1]
  const time = /Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(stderr)
  const durationMs = time === null ? undefined
    : ((Number(time[1]) * 60 + Number(time[2])) * 60 + Number(time[3])) * 1000
  return {
    ...container === undefined ? {} : { container },
    ...codec === undefined ? {} : { codec },
    ...durationMs === undefined ? {} : { durationMs },
  }
}

/** whisper.cpp's JSON output (`-oj`), the fields read here. */
interface WhisperJson {
  readonly result?: { readonly language?: string }
  readonly transcription?: readonly { readonly offsets?: { readonly from?: number; readonly to?: number }; readonly text?: string }[]
}

/**
 * Transcribe samples with whisper.cpp's command-line program.
 * @param run - the program runner.
 * @param command - the program's argv prefix.
 * @param model - path of the ggml model file.
 * @param pcm - the samples; mixed to mono and resampled to 16 kHz here.
 * @param language - ISO 639-1 code, or undefined for whisper's detection.
 * @param signal - cancellation.
 * @returns the detected language and timed segments.
 * @throws {@link AudioError} `AUDIO_DECODER_UNAVAILABLE` when the program is missing, `AUDIO_TRANSCRIPTION_FAILED` when it fails.
 */
export async function whisperTranscribe(
  run: CommandRunner,
  command: readonly string[],
  model: string,
  pcm: PcmAudio,
  language: string | undefined,
  signal?: AbortSignal,
): Promise<{ language?: string; segments: TranscriptSegment[] }> {
  return await withTempDir(async (dir) => {
    const input = join(dir, 'input.wav')
    const base = join(dir, 'output')
    await writeFile(input, encodeWav16({ sampleRate: 16000, channels: [resample(mixDown(pcm), pcm.sampleRate, 16000)] }))
    const outcome = await runOrExplain(run, [...command, '-m', model, '-f', input, '-l', language ?? 'auto', '-oj', '-of', base, '-np'], dir, 'whisper.cpp', 'AUDIO_DECODER_UNAVAILABLE', signal)
    if (outcome.exitCode !== 0) {
      throw new AudioError(`whisper.cpp failed: ${lastLines(outcome.stderr)}`, 'AUDIO_TRANSCRIPTION_FAILED')
    }
    let parsed: WhisperJson
    try {
      parsed = JSON.parse(await readFile(`${base}.json`, 'utf8')) as WhisperJson
    } catch (error) {
      throw new AudioError(`whisper.cpp wrote no readable JSON: ${error instanceof Error ? error.message : String(error)}`, 'AUDIO_TRANSCRIPTION_FAILED', { cause: error })
    }
    const segments: TranscriptSegment[] = []
    for (const piece of parsed.transcription ?? []) {
      const text = (piece.text ?? '').trim()
      if (text.length === 0) continue
      segments.push({ startMs: piece.offsets?.from ?? 0, endMs: piece.offsets?.to ?? 0, text })
    }
    const detected = parsed.result?.language ?? language
    return { ...detected === undefined ? {} : { language: detected }, segments }
  })
}

async function runOrExplain(
  run: CommandRunner,
  argv: readonly string[],
  cwd: string,
  label: string,
  code: string,
  signal: AbortSignal | undefined,
): Promise<CommandOutcome> {
  try {
    return await run(argv, cwd, signal)
  } catch (error) {
    if (signal?.aborted === true) throw new AudioError(`${label} was cancelled`, 'AUDIO_ABORTED', { cause: error })
    if (error instanceof CommandNotFoundError) {
      throw new AudioError(`${label} is not installed or not on PATH (tried "${String(argv[0])}"); install it or set its command in the audio-local config`, code, { cause: error })
    }
    throw error
  }
}

function lastLines(text: string): string {
  const lines = text.trim().split(/\r?\n/).filter(line => line.trim().length > 0)
  return lines.length === 0 ? 'it printed nothing' : lines.slice(-3).join(' | ')
}
