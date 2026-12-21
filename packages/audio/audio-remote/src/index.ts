/**
 * The remote transcription provider (`remote`) for `ctx.audio`: it posts the audio to an OpenAI-compatible
 * `/audio/transcriptions` endpoint and asks for timed segments (`response_format: verbose_json`). It is usable only
 * when an API key is configured, and it sends the key only to the configured endpoint.
 * @module @eddym06/traceagent-audio-remote
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { AudioError, encodeWav16 } from '@eddym06/traceagent-audio'
import type { AudioSource, AudioTranscriptionProvider, Transcript, TranscriptSegment, TranscriptionSpec } from '@eddym06/traceagent-audio'
import { launchEnvironmentOf } from '@eddym06/traceagent-launch-environment'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'audio-remote'

/** The audio seam this provider registers into. */
export const inject = ['audio']

/** Configuration of the remote provider. */
export interface Config {
  /** API key; falls back to `OPENAI_API_KEY` in the launch environment. Empty leaves the provider unavailable. */
  apiKey?: string
  /** Endpoint base; `/audio/transcriptions` is appended. */
  baseUrl?: string
  /** Transcription model name. */
  model?: string
  /** Largest upload, in bytes; the OpenAI endpoint refuses files over 25 MB. */
  maxUploadBytes?: number
  /** Longest request, in milliseconds. */
  requestTimeoutMs?: number
}

export const Config: z<Config> = z.object({
  apiKey: z.string(),
  baseUrl: z.string().default('https://api.openai.com/v1'),
  model: z.string().default('whisper-1'),
  maxUploadBytes: z.natural().min(1).default(25_000_000),
  requestTimeoutMs: z.natural().min(1000).default(120_000),
})

/** Resolved settings of the remote provider. */
export interface RemoteSettings {
  readonly apiKey: string
  readonly baseUrl: string
  readonly model: string
  readonly maxUploadBytes: number
  readonly requestTimeoutMs: number
}

/** The `verbose_json` fields read here. */
interface VerboseJson {
  readonly language?: string
  readonly text?: string
  readonly segments?: readonly { readonly start?: number; readonly end?: number; readonly text?: string; readonly avg_logprob?: number }[]
}

/**
 * The file to upload: the source's own bytes, or decoded samples cut to `maxDurationMs` and written as WAV.
 * @param source - the audio.
 * @param maxDurationMs - most milliseconds of decoded samples sent.
 * @returns the bytes, the file name, and whether samples were cut.
 */
export function uploadOf(source: AudioSource, maxDurationMs: number): { bytes: Uint8Array; name: string; truncated: boolean } {
  if (source.kind === 'bytes') return { bytes: source.bytes, name: source.name.split(/[\\/]/).pop() as string, truncated: false }
  const { sampleRate, channels } = source.pcm
  const frames = channels[0]?.length ?? 0
  const limit = Math.min(frames, Math.floor(sampleRate * maxDurationMs / 1000))
  return {
    bytes: encodeWav16({ sampleRate, channels: channels.map(channel => channel.subarray(0, limit)) }),
    name: 'clip.wav',
    truncated: limit < frames,
  }
}

/** Transcription provider `remote`. */
export class RemoteAudioTranscriptionProvider implements AudioTranscriptionProvider {
  readonly id = 'remote'

  /** @param settings - the resolved settings. */
  constructor(private readonly settings: RemoteSettings) {}

  available(): boolean {
    return this.settings.apiKey.length > 0
  }

  async transcribe(source: AudioSource, spec: TranscriptionSpec, signal?: AbortSignal): Promise<Transcript> {
    const upload = uploadOf(source, spec.maxDurationMs)
    if (upload.bytes.length > this.settings.maxUploadBytes) {
      throw new AudioError(`the audio is ${String(upload.bytes.length)} bytes, over the ${String(this.settings.maxUploadBytes)}-byte upload limit (maxUploadBytes)`, 'AUDIO_TRANSCRIPTION_FAILED')
    }
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(upload.bytes)]), upload.name)
    form.append('model', this.settings.model)
    form.append('response_format', 'verbose_json')
    form.append('timestamp_granularities[]', 'segment')
    if (spec.language !== undefined) form.append('language', spec.language)
    const deadline = AbortSignal.timeout(this.settings.requestTimeoutMs)
    let response: Response
    try {
      response = await fetch(`${this.settings.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`, {
        method: 'POST',
        redirect: 'error',
        headers: { authorization: `Bearer ${this.settings.apiKey}`, accept: 'application/json' },
        body: form,
        signal: signal === undefined ? deadline : AbortSignal.any([signal, deadline]),
      })
    } catch (error) {
      if (signal?.aborted === true) throw new AudioError('the transcription request was cancelled', 'AUDIO_ABORTED', { cause: error })
      const reason = deadline.aborted ? `took longer than ${String(this.settings.requestTimeoutMs)} ms` : `failed: ${error instanceof Error ? error.message : String(error)}`
      throw new AudioError(`the transcription request ${reason}`, 'AUDIO_TRANSCRIPTION_FAILED', { cause: error })
    }
    const body = await response.text()
    if (!response.ok) {
      throw new AudioError(`the transcription endpoint answered HTTP ${String(response.status)}: ${body.slice(0, 300)}`, 'AUDIO_TRANSCRIPTION_FAILED')
    }
    let parsed: VerboseJson
    try {
      parsed = JSON.parse(body) as VerboseJson
    } catch (error) {
      throw new AudioError('the transcription endpoint did not answer with JSON', 'AUDIO_TRANSCRIPTION_FAILED', { cause: error })
    }
    return transcriptOf(this.id, parsed, upload.truncated)
  }
}

/**
 * A transcript from a `verbose_json` answer. An answer without segments becomes one segment with the whole text.
 * @param provider - the provider id.
 * @param json - the parsed answer.
 * @param truncated - whether the uploaded audio was cut.
 * @returns the transcript.
 */
export function transcriptOf(provider: string, json: VerboseJson, truncated: boolean): Transcript {
  const segments: TranscriptSegment[] = []
  for (const segment of json.segments ?? []) {
    const text = (segment.text ?? '').trim()
    if (text.length === 0) continue
    segments.push({
      startMs: Math.round((segment.start ?? 0) * 1000),
      endMs: Math.round((segment.end ?? 0) * 1000),
      text,
      ...segment.avg_logprob === undefined ? {} : { confidence: Math.min(1, Math.max(0, Math.exp(segment.avg_logprob))) },
    })
  }
  const whole = (json.text ?? '').trim()
  if (segments.length === 0 && whole.length > 0) segments.push({ startMs: 0, endMs: 0, text: whole })
  return {
    provider,
    ...json.language === undefined ? {} : { language: json.language },
    segments,
    text: segments.map(segment => segment.text).join(' '),
    truncated,
  }
}

/**
 * Register the remote transcription provider with `ctx.audio`.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as Required<Config>
  ctx.audio.registerTranscriptionProvider(new RemoteAudioTranscriptionProvider({
    apiKey: config.apiKey ?? launchEnvironmentOf(ctx).get('OPENAI_API_KEY')?.value ?? '',
    baseUrl: resolved.baseUrl,
    model: resolved.model,
    maxUploadBytes: resolved.maxUploadBytes,
    requestTimeoutMs: resolved.requestTimeoutMs,
  }))
}
