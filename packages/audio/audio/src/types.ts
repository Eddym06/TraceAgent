/**
 * Vocabulary for the audio capability seam (`ctx.audio`): sources, the analysis and transcription specs a consumer
 * resolves from its own configuration, the structured results, and the {@link AudioError} codes.
 * @module @eddym06/traceagent-audio/types
 */

import { HarnessError } from '@eddym06/traceagent-llm'

/** Decoded audio: one `Float32Array` of samples in `[-1, 1]` per channel, all of the same length. */
export interface PcmAudio {
  /** Samples per second of every channel. */
  readonly sampleRate: number
  /** One sample array per channel. */
  readonly channels: readonly Float32Array[]
}

/**
 * What a provider analyses. `bytes` is an encoded file the consumer read (its `name` gives the extension a
 * decoder may need); `pcm` is audio that is already decoded, such as a browser capture, and `label` names it in
 * results.
 */
export type AudioSource =
  | { readonly kind: 'bytes'; readonly bytes: Uint8Array; readonly name: string }
  | { readonly kind: 'pcm'; readonly pcm: PcmAudio; readonly label: string }

/** Limits and thresholds for one analysis; the consumer resolves every field from its `Config`. */
export interface AudioAnalysisSpec {
  /** Audio after this many milliseconds is not decoded; the result says it was truncated. */
  readonly maxDurationMs: number
  /** A frame or stretch quieter than this RMS level, in dBFS, counts as silence. */
  readonly silenceThresholdDb: number
  /** A sample whose absolute value reaches this linear level (0–1) counts as clipped. */
  readonly clipLevel: number
  /** Frame length for silence, event, and spectrum analysis, in milliseconds. */
  readonly frameMs: number
  /** Most events or clipping spans listed; the rest are counted. */
  readonly maxEvents: number
}

/** Facts about the decoded stream. */
export interface AudioMetadata {
  /** Container format: `wav`, an ffmpeg format name, or `pcm` for decoded input. */
  readonly container: string
  /** Codec name when the decoder reports one. */
  readonly codec?: string
  /** Samples per second. */
  readonly sampleRate: number
  /** Channel count. */
  readonly channels: number
  /** Duration of the whole stream, in milliseconds, when the decoder knows it. */
  readonly durationMs: number
  /** Milliseconds actually decoded and analysed. */
  readonly analysedMs: number
  /** True when the stream was longer than `maxDurationMs` and only its start was analysed. */
  readonly truncated: boolean
}

/** One stretch of time, in milliseconds from the start. */
export interface AudioSpan {
  readonly startMs: number
  readonly endMs: number
}

/** Clipped samples: consecutive clipped samples on any channel form one run. */
export interface AudioClipping {
  /** Number of runs of clipped samples. */
  readonly runs: number
  /** Clipped samples over all channels. */
  readonly samples: number
  /** The first `maxEvents` runs. */
  readonly spans: readonly AudioSpan[]
}

/** Share of spectral energy per band, each in `[0, 1]`; zero for all bands in silence. */
export interface AudioBands {
  /** Below 250 Hz. */
  readonly subBass: number
  /** 250 Hz to 2 kHz. */
  readonly lowMid: number
  /** 2 kHz to 6 kHz. */
  readonly highMid: number
  /** Above 6 kHz. */
  readonly high: number
}

/** Signal measurements over the analysed audio (all channels mixed to mono, except clipping). */
export interface AudioMetrics {
  /** RMS level in dBFS; `-Infinity` for digital silence. */
  readonly rmsDb: number
  /** Peak absolute sample level in dBFS over all channels; `-Infinity` for digital silence. */
  readonly peakDb: number
  /** Silence before the first non-silent frame, in milliseconds. */
  readonly leadingSilenceMs: number
  /** Silence after the last non-silent frame, in milliseconds. */
  readonly trailingSilenceMs: number
  /** Share of frames under the silence threshold, in `[0, 1]`. */
  readonly silentShare: number
  /** Clipped samples. */
  readonly clipping: AudioClipping
  /** Frequency of the strongest spectral peak over the non-silent frames, in hertz; absent in silence. */
  readonly dominantHz?: number
  /** Energy share per band. */
  readonly bands: AudioBands
}

/** Result of {@link AudioAnalysisProvider.inspect}. */
export interface AudioInspection {
  readonly metadata: AudioMetadata
  readonly metrics: AudioMetrics
}

/**
 * Label of one event segment. `tone` is one strong spectral peak, `speech` is energy concentrated in the voice
 * band with syllable-rate level changes, `noise` is a flat spectrum, and `sound` is any other non-silent audio.
 */
export type AudioEventKind = 'silence' | 'tone' | 'speech' | 'noise' | 'sound'

/** One segment of neighbouring frames that share a label. */
export interface AudioEvent extends AudioSpan {
  readonly kind: AudioEventKind
  /** RMS level of the segment in dBFS. */
  readonly levelDb: number
  /** Median dominant frequency of a `tone` segment, in hertz. */
  readonly frequencyHz?: number
  /** True when any sample of the segment is clipped. */
  readonly clipped: boolean
}

/** Result of {@link AudioAnalysisProvider.detectEvents}. */
export interface AudioEvents {
  readonly metadata: AudioMetadata
  /** The first `maxEvents` segments, in time order. */
  readonly events: readonly AudioEvent[]
  /** Segments found in total, including the ones not listed. */
  readonly total: number
}

/** Limits for one transcription; the consumer resolves every field from its `Config`. */
export interface TranscriptionSpec {
  /** Audio after this many milliseconds is not transcribed; the result says it was truncated. */
  readonly maxDurationMs: number
  /** Most characters of transcript text kept; the seam cuts longer transcripts. */
  readonly maxTranscriptChars: number
  /** ISO 639-1 language code, or omitted for the provider's own detection. */
  readonly language?: string
}

/** One timed piece of a transcript. */
export interface TranscriptSegment extends AudioSpan {
  readonly text: string
  /** Provider confidence in `[0, 1]`, when the provider reports one. */
  readonly confidence?: number
}

/** Result of {@link AudioTranscriptionProvider.transcribe}. */
export interface Transcript {
  /** Id of the provider that answered. */
  readonly provider: string
  /** Language the provider detected or was given. */
  readonly language?: string
  /** Timed segments, in time order. */
  readonly segments: readonly TranscriptSegment[]
  /** Whole text: the segment texts joined with spaces, capped at `maxTranscriptChars`. */
  readonly text: string
  /** True when audio after `maxDurationMs` or text after `maxTranscriptChars` was dropped. */
  readonly truncated: boolean
}

/** A backend that decodes and measures audio. */
export interface AudioAnalysisProvider {
  /** Registry key. */
  readonly id: string
  /** Whether the provider can run now. */
  available(): boolean
  /**
   * Measure one source.
   * @param source - the audio.
   * @param spec - limits and thresholds.
   * @param signal - cancellation.
   * @returns the metadata and metrics.
   */
  inspect(source: AudioSource, spec: AudioAnalysisSpec, signal?: AbortSignal): Promise<AudioInspection>
  /**
   * Label the segments of one source.
   * @param source - the audio.
   * @param spec - limits and thresholds.
   * @param signal - cancellation.
   * @returns the metadata and labelled segments.
   */
  detectEvents(source: AudioSource, spec: AudioAnalysisSpec, signal?: AbortSignal): Promise<AudioEvents>
}

/** A backend that turns speech into timed text. */
export interface AudioTranscriptionProvider {
  /** Registry key. */
  readonly id: string
  /** Whether the provider can run now, for example whether its binary, model, or key is configured. */
  available(): boolean
  /**
   * Transcribe one source.
   * @param source - the audio.
   * @param spec - limits and language.
   * @param signal - cancellation.
   * @returns the transcript.
   */
  transcribe(source: AudioSource, spec: TranscriptionSpec, signal?: AbortSignal): Promise<Transcript>
}

/**
 * Failure of the audio capability. Codes: `AUDIO_DUPLICATE_PROVIDER`, `AUDIO_PROVIDER_CONFIGURED_MISSING`,
 * `AUDIO_PROVIDER_CONFIGURED_UNAVAILABLE`, `AUDIO_PROVIDER_UNAVAILABLE`, `AUDIO_PROVIDER_AMBIGUOUS`,
 * `AUDIO_UNSUPPORTED_FORMAT`, `AUDIO_INVALID_FILE`, `AUDIO_DECODER_UNAVAILABLE`, `AUDIO_DECODER_FAILED`,
 * `AUDIO_TRANSCRIPTION_FAILED`, `AUDIO_ABORTED`.
 */
export class AudioError extends HarnessError {}
