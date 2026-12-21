/**
 * The local audio provider (`local`) for `ctx.audio`. Analysis needs no key and no binary for WAV: decoding,
 * levels, silence, clipping, spectrum, and event segments run in TypeScript. Compressed formats are decoded by
 * ffmpeg when `ffmpegCommand` resolves. Transcription runs whisper.cpp and is available only when `whisperModel`
 * names a model file.
 * @module @eddym06/traceagent-audio-local
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { AudioError } from '@eddym06/traceagent-audio'
import type {
  AudioAnalysisProvider,
  AudioAnalysisSpec,
  AudioEvents,
  AudioInspection,
  AudioMetadata,
  AudioSource,
  AudioTranscriptionProvider,
  PcmAudio,
  Transcript,
  TranscriptionSpec,
} from '@eddym06/traceagent-audio'
import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import type { SubprocessOutputReader } from '@eddym06/traceagent-subprocess'
import { analyse, measureFrames, segmentEvents } from './dsp.ts'
import type { AnalysisSettings } from './dsp.ts'
import { CommandNotFoundError, ffmpegDecode, whisperTranscribe } from './external.ts'
import type { CommandRunner } from './external.ts'
import { decodeWav, isWav } from './wav.ts'

export {
  analyse, bandShares, classifyFrame, fft, findClipping, measureFrames, mixDown, nextPowerOfTwo, powerSpectrum, resample,
  segmentEvents, spectrumFacts, toDb,
} from './dsp.ts'
export type { AnalysisSettings, Frame, SpectrumFacts } from './dsp.ts'
export { CommandNotFoundError, ffmpegDecode, probeFacts, whisperTranscribe, withTempDir } from './external.ts'
export type { CommandOutcome, CommandRunner, FfmpegDecoded } from './external.ts'
export { decodeWav, encodeWav16, isWav } from './wav.ts'
export type { DecodedWav } from './wav.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'audio-local'

/** The audio seam this provider registers into, and the subprocess service its external programs run under. */
export const inject = ['audio', 'subprocess']

/** Configuration of the local provider. */
export interface Config {
  /** ffmpeg's argv prefix, for formats other than PCM or float WAV. */
  ffmpegCommand?: string[]
  /** whisper.cpp's command-line program argv prefix. */
  whisperCommand?: string[]
  /** Path of the whisper.cpp ggml model file; empty leaves local transcription unavailable. */
  whisperModel?: string
  /** Longest run of ffmpeg or whisper.cpp, in milliseconds. */
  commandTimeoutMs?: number
  /** Termination grace for an external program, in milliseconds. */
  graceMs?: number
  /** Share of a frame's power near its peak at which the frame is a tone. */
  toneShare?: number
  /** Spectral flatness at which a frame is noise. */
  noiseFlatness?: number
  /** Share of power in the 300–3400 Hz band at which a frame may be speech. */
  speechShare?: number
  /** Level spread, in dB, a voice-band run needs to count as speech. */
  speechModulationDb?: number
}

export const Config: z<Config> = z.object({
  ffmpegCommand: z.array(z.string()).min(1).default(['ffmpeg']),
  whisperCommand: z.array(z.string()).min(1).default(['whisper-cli']),
  whisperModel: z.string().default(''),
  commandTimeoutMs: z.natural().min(1000).default(300_000),
  graceMs: z.natural().min(1).default(2000),
  toneShare: z.number().min(0).max(1).default(0.5),
  noiseFlatness: z.number().min(0).max(1).default(0.35),
  speechShare: z.number().min(0).max(1).default(0.6),
  speechModulationDb: z.number().min(0).default(3),
})

/** Resolved settings of the local provider. */
export type LocalSettings = Required<Config>

/** Samples decoded from a source, with the stream facts the results report. */
export interface DecodedSource {
  readonly pcm: PcmAudio
  readonly metadata: AudioMetadata
}

/**
 * Decode a source to samples, at most its first `maxDurationMs`.
 * @param run - the program runner, for ffmpeg.
 * @param settings - the provider settings.
 * @param source - the audio.
 * @param maxDurationMs - most milliseconds decoded.
 * @param signal - cancellation.
 * @returns the samples and metadata.
 */
export async function decodeSource(
  run: CommandRunner,
  settings: LocalSettings,
  source: AudioSource,
  maxDurationMs: number,
  signal?: AbortSignal,
): Promise<DecodedSource> {
  if (source.kind === 'pcm') {
    const { sampleRate, channels } = source.pcm
    const frames = channels[0]?.length ?? 0
    const limit = Math.min(frames, Math.floor(sampleRate * maxDurationMs / 1000))
    return {
      pcm: { sampleRate, channels: channels.map(channel => channel.subarray(0, limit)) },
      metadata: metadata('pcm', undefined, sampleRate, channels.length, frames / sampleRate * 1000, limit / sampleRate * 1000, limit < frames),
    }
  }
  if (isWav(source.bytes)) {
    try {
      const wav = decodeWav(source.bytes, maxDurationMs)
      return { pcm: wav.pcm, metadata: metadataOf('wav', wav) }
    } catch (error) {
      // Only another WAV codec goes on to ffmpeg; a damaged file stays an error.
      if (!(error instanceof AudioError) || error.code !== 'AUDIO_UNSUPPORTED_FORMAT') throw error
    }
  }
  const decoded = await ffmpegDecode(run, settings.ffmpegCommand, source.bytes, source.name, maxDurationMs, signal)
  return { pcm: decoded.pcm, metadata: metadataOf(decoded.container, decoded) }
}

function metadataOf(container: string, decoded: { pcm: PcmAudio; codec: string; durationMs: number; truncated: boolean }): AudioMetadata {
  const { sampleRate, channels } = decoded.pcm
  // A decoded WAV always has at least one channel; decodeWav rejects zero.
  const analysedMs = (channels[0] as Float32Array).length / sampleRate * 1000
  return metadata(container, decoded.codec, sampleRate, channels.length, decoded.durationMs, analysedMs, decoded.truncated)
}

function metadata(
  container: string,
  codec: string | undefined,
  sampleRate: number,
  channels: number,
  durationMs: number,
  analysedMs: number,
  truncated: boolean,
): AudioMetadata {
  return { container, ...codec === undefined ? {} : { codec }, sampleRate, channels, durationMs, analysedMs, truncated }
}

function analysisSettings(settings: LocalSettings, spec: AudioAnalysisSpec): AnalysisSettings {
  return {
    frameMs: spec.frameMs,
    silenceThresholdDb: spec.silenceThresholdDb,
    clipLevel: spec.clipLevel,
    maxEvents: spec.maxEvents,
    toneShare: settings.toneShare,
    noiseFlatness: settings.noiseFlatness,
    speechShare: settings.speechShare,
    speechModulationDb: settings.speechModulationDb,
  }
}

/** Analysis provider `local`: always available. */
export class LocalAudioAnalysisProvider implements AudioAnalysisProvider {
  readonly id = 'local'

  /**
   * @param run - the program runner, for ffmpeg.
   * @param settings - the provider settings.
   */
  constructor(private readonly run: CommandRunner, private readonly settings: LocalSettings) {}

  available(): boolean {
    return true
  }

  async inspect(source: AudioSource, spec: AudioAnalysisSpec, signal?: AbortSignal): Promise<AudioInspection> {
    const decoded = await decodeSource(this.run, this.settings, source, spec.maxDurationMs, signal)
    return { metadata: decoded.metadata, metrics: analyse(decoded.pcm, analysisSettings(this.settings, spec)) }
  }

  async detectEvents(source: AudioSource, spec: AudioAnalysisSpec, signal?: AbortSignal): Promise<AudioEvents> {
    const decoded = await decodeSource(this.run, this.settings, source, spec.maxDurationMs, signal)
    const settings = analysisSettings(this.settings, spec)
    const events = segmentEvents(measureFrames(decoded.pcm, settings).frames, settings)
    return { metadata: decoded.metadata, events: events.slice(0, spec.maxEvents), total: events.length }
  }
}

/** Transcription provider `local`: whisper.cpp, available when a model file is configured. */
export class LocalAudioTranscriptionProvider implements AudioTranscriptionProvider {
  readonly id = 'local'

  /**
   * @param run - the program runner, for ffmpeg and whisper.cpp.
   * @param settings - the provider settings.
   */
  constructor(private readonly run: CommandRunner, private readonly settings: LocalSettings) {}

  available(): boolean {
    return this.settings.whisperModel.length > 0
  }

  async transcribe(source: AudioSource, spec: TranscriptionSpec, signal?: AbortSignal): Promise<Transcript> {
    const decoded = await decodeSource(this.run, this.settings, source, spec.maxDurationMs, signal)
    const { whisperCommand, whisperModel } = this.settings
    const result = await whisperTranscribe(this.run, whisperCommand, whisperModel, decoded.pcm, spec.language, signal)
    return {
      provider: this.id,
      ...result.language === undefined ? {} : { language: result.language },
      segments: result.segments,
      text: result.segments.map(segment => segment.text).join(' '),
      truncated: decoded.metadata.truncated,
    }
  }
}

/**
 * A {@link CommandRunner} over `ctx.subprocess`, with the provider's timeout and grace.
 * @param ctx - the plugin context.
 * @param settings - the provider settings.
 * @returns the runner.
 */
export function subprocessRunner(ctx: Context, settings: LocalSettings): CommandRunner {
  return async (argv, cwd, signal) => {
    const [program = '', ...rest] = argv
    let executable: string
    try {
      executable = await ctx.subprocess.resolveExecutable(program, undefined, signal)
    } catch (error) {
      throw new CommandNotFoundError(`cannot resolve "${program}"`, { cause: error })
    }
    const deadline = AbortSignal.timeout(settings.commandTimeoutMs)
    const handle = ctx.subprocess.spawn({
      argv: [executable, ...rest],
      cwd,
      stdio: { stdin: 'ignore', stdout: { maxBytes: 256 * 1024 }, stderr: { maxBytes: 256 * 1024 } },
      graceMs: settings.graceMs,
      ...hostBinaryContainment(),
      signal: signal === undefined ? deadline : AbortSignal.any([signal, deadline]),
    })
    const outcome = await handle.done
    if (signal?.aborted === true) throw new AudioError(`${program} was cancelled`, 'AUDIO_ABORTED')
    if (deadline.aborted) throw new AudioError(`${program} ran longer than ${String(settings.commandTimeoutMs)} ms`, 'AUDIO_DECODER_FAILED')
    return {
      exitCode: outcome.exitCode,
      // Both streams are collected by the spawn spec above, so both readers exist.
      stdout: (handle.collected.stdout as SubprocessOutputReader).readFrom(0).text,
      stderr: (handle.collected.stderr as SubprocessOutputReader).readFrom(0).text,
    }
  }
}

/**
 * Register the local analysis and transcription providers with `ctx.audio`.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export function apply(ctx: Context, config: Config): void {
  const settings = config as LocalSettings
  const run = subprocessRunner(ctx, settings)
  ctx.audio.registerAnalysisProvider(new LocalAudioAnalysisProvider(run, settings))
  ctx.audio.registerTranscriptionProvider(new LocalAudioTranscriptionProvider(run, settings))
}
