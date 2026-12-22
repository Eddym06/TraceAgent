/**
 * Service Definition for the audio capability seam (`ctx.audio`): registries and provider-selecting execution for
 * analysis (metadata, signal metrics, event segments) and transcription. Duplicate ids are rejected. At execution
 * time a configured provider must exist and be usable; without one, exactly one usable provider is required, so
 * selection never depends on registration order. The seam caps transcript text at the request's
 * `maxTranscriptChars`.
 * @module @eddym06/traceagent-audio
 */

import { Context, Service } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type {
  AudioAnalysisProvider,
  AudioAnalysisSpec,
  AudioEvents,
  AudioInspection,
  AudioSource,
  AudioTranscriptionProvider,
  Transcript,
  TranscriptionSpec,
} from './types.ts'
import { AudioError } from './types.ts'

export { AudioError } from './types.ts'
export { encodeWav16 } from './wav.ts'
export type {
  AudioAnalysisProvider,
  AudioAnalysisSpec,
  AudioBands,
  AudioClipping,
  AudioEvent,
  AudioEventKind,
  AudioEvents,
  AudioInspection,
  AudioMetadata,
  AudioMetrics,
  AudioSource,
  AudioSpan,
  AudioTranscriptionProvider,
  PcmAudio,
  Transcript,
  TranscriptSegment,
  TranscriptionSpec,
} from './types.ts'

declare module '@eddym06/cordis' {
  interface Context {
    audio: AudioRuntime
  }
}

/** Config for the audio seam. Both ids are optional: a single registered usable provider auto-selects. */
export interface AudioRuntimeConfig {
  /** Explicit analysis provider id. Omitted = auto-select when exactly one is usable. */
  readonly analysisProvider?: string
  /** Explicit transcription provider id. Omitted = auto-select when exactly one is usable. */
  readonly transcriptionProvider?: string
}

/**
 * The audio service, registered as `ctx.audio`.
 *
 * Selection, resolved at execution time and never order-dependent:
 * - a configured id that is registered and `available()` → that provider;
 * - a configured id not registered → `AUDIO_PROVIDER_CONFIGURED_MISSING`;
 * - a configured id registered but unavailable → `AUDIO_PROVIDER_CONFIGURED_UNAVAILABLE`;
 * - no id configured and exactly one usable provider → that provider;
 * - no id configured and several usable providers → `AUDIO_PROVIDER_AMBIGUOUS`;
 * - no id configured and no usable provider → `AUDIO_PROVIDER_UNAVAILABLE`.
 */
export class AudioRuntime extends Service {
  static Config: z<AudioRuntimeConfig> = z.object({
    analysisProvider: z.string(),
    transcriptionProvider: z.string(),
  })

  private readonly analysisProviders = new Map<string, AudioAnalysisProvider>()
  private readonly transcriptionProviders = new Map<string, AudioTranscriptionProvider>()
  private readonly analysisId: string | undefined
  private readonly transcriptionId: string | undefined

  constructor(ctx: Context, config: AudioRuntimeConfig = {}) {
    super(ctx, 'audio')
    this.analysisId = config.analysisProvider
    this.transcriptionId = config.transcriptionProvider
  }

  /**
   * Register an analysis provider. Throws {@link AudioError} `AUDIO_DUPLICATE_PROVIDER` when its id is taken.
   * @param provider - the provider; its `id` is the registry key.
   * @returns the disposer that unregisters it; it is also disposed with the calling fiber.
   */
  registerAnalysisProvider(provider: AudioAnalysisProvider): () => void {
    return this.register(this.analysisProviders, provider)
  }

  /**
   * Register a transcription provider. Throws {@link AudioError} `AUDIO_DUPLICATE_PROVIDER` when its id is taken.
   * @param provider - the provider; its `id` is the registry key.
   * @returns the disposer that unregisters it; it is also disposed with the calling fiber.
   */
  registerTranscriptionProvider(provider: AudioTranscriptionProvider): () => void {
    return this.register(this.transcriptionProviders, provider)
  }

  /**
   * Whether a transcription would find a provider now, under the selection rules above.
   * @returns true when {@link transcribe} would reach a provider.
   */
  canTranscribe(): boolean {
    try {
      select('transcription', this.transcriptionProviders, this.transcriptionId)
      return true
    } catch {
      // The selection error is the answer "no"; callers that need its message call transcribe().
      return false
    }
  }

  /**
   * Metadata and signal metrics of one source, from the selected analysis provider.
   * @param source - the audio.
   * @param spec - limits and thresholds.
   * @param signal - cancellation.
   * @returns the inspection.
   */
  async inspect(source: AudioSource, spec: AudioAnalysisSpec, signal?: AbortSignal): Promise<AudioInspection> {
    return await select('analysis', this.analysisProviders, this.analysisId).inspect(source, spec, signal)
  }

  /**
   * Labelled event segments of one source, from the selected analysis provider.
   * @param source - the audio.
   * @param spec - limits and thresholds.
   * @param signal - cancellation.
   * @returns the events.
   */
  async detectEvents(source: AudioSource, spec: AudioAnalysisSpec, signal?: AbortSignal): Promise<AudioEvents> {
    return await select('analysis', this.analysisProviders, this.analysisId).detectEvents(source, spec, signal)
  }

  /**
   * Timed transcript of one source, from the selected transcription provider, with its text capped at
   * `spec.maxTranscriptChars`.
   * @param source - the audio.
   * @param spec - limits and language.
   * @param signal - cancellation.
   * @returns the transcript.
   */
  async transcribe(source: AudioSource, spec: TranscriptionSpec, signal?: AbortSignal): Promise<Transcript> {
    const transcript = await select('transcription', this.transcriptionProviders, this.transcriptionId).transcribe(source, spec, signal)
    return capTranscript(transcript, spec.maxTranscriptChars)
  }

  private register<P extends { readonly id: string }>(store: Map<string, P>, provider: P): () => void {
    if (store.has(provider.id)) {
      throw new AudioError(`an audio provider with id "${provider.id}" is already registered`, 'AUDIO_DUPLICATE_PROVIDER')
    }
    const dispose = this.ctx.effect(function* () {
      store.set(provider.id, provider)
      yield () => store.delete(provider.id)
    }, 'audio.registerProvider()')
    // ctx.effect's disposer returns an always-resolved Promise; this API is synchronous.
    return () => void dispose()
  }
}

/** Resolve the selected provider or throw the matching {@link AudioError}. */
function select<P extends { readonly id: string; available(): boolean }>(
  kind: string,
  providers: ReadonlyMap<string, P>,
  configuredId: string | undefined,
): P {
  if (configuredId !== undefined) {
    const provider = providers.get(configuredId)
    if (provider === undefined) {
      throw new AudioError(`configured ${kind} provider "${configuredId}" is not registered`, 'AUDIO_PROVIDER_CONFIGURED_MISSING')
    }
    if (!provider.available()) {
      throw new AudioError(`configured ${kind} provider "${configuredId}" is registered but unavailable`, 'AUDIO_PROVIDER_CONFIGURED_UNAVAILABLE')
    }
    return provider
  }
  const usable = [...providers.values()].filter(provider => provider.available())
  const [single] = usable
  if (single === undefined) throw new AudioError(`no usable audio ${kind} provider is registered`, 'AUDIO_PROVIDER_UNAVAILABLE')
  if (usable.length > 1) {
    const ids = usable.map(provider => provider.id).join(', ')
    throw new AudioError(`multiple usable audio ${kind} providers are registered (${ids}); configure one explicitly`, 'AUDIO_PROVIDER_AMBIGUOUS')
  }
  return single
}

/**
 * Cut a transcript's text to `maxChars` and drop the segments that start after the cut.
 * @param transcript - the provider's transcript.
 * @param maxChars - most characters of text.
 * @returns the transcript, unchanged when it fits.
 */
export function capTranscript(transcript: Transcript, maxChars: number): Transcript {
  if (transcript.text.length <= maxChars) return transcript
  const text = transcript.text.slice(0, maxChars)
  const segments: Transcript['segments'][number][] = []
  let used = 0
  for (const segment of transcript.segments) {
    if (used >= maxChars) break
    const room = maxChars - used
    segments.push(segment.text.length <= room ? segment : { ...segment, text: segment.text.slice(0, room) })
    used += segment.text.length + 1
  }
  return { ...transcript, text, segments, truncated: true }
}

export default AudioRuntime
