# Audio

The audio seam is a [capability seam](../glossary.md#capability-seam) on one `ctx.audio` service, split across packages: Service Definition ([ta-audio](../../packages/audio/audio), `ctx.audio` + the analysis and transcription provider registries), Service Providers ([ta-audio-local](../../packages/audio/audio-local), keyless analysis, ffmpeg decoding, optional whisper.cpp transcription; [ta-audio-remote](../../packages/audio/audio-remote), transcription through an OpenAI-compatible endpoint, disabled in the base bundle), and Consumer ([ta-tool-audio](../../packages/audio/tool-audio), the `audio_inspect`, `audio_events`, `audio_transcribe`, and `audio_browser_listen` tool schemas). Audio is one optional capability, not part of the agent-loop spine. The design and remaining work are tracked in [audio-engine-PROGRESS.md](../audio-engine-PROGRESS.md).

Source: [`packages/audio/audio/src/types.ts`](../../packages/audio/audio/src/types.ts)

## Why one service has two registries

Analysis (metadata, signal metrics, event segments) and transcription change for different reasons: analysis is local arithmetic over samples, while transcription needs a model, either a local whisper.cpp file or a remote API with a key. One service keeps one selection policy, one `AudioError` vocabulary, and one configuration surface; the two registries let a deployment pin the transcription provider without touching analysis. A provider registers a capability, never a tool; the model-facing names live in `ta-tool-audio`.

## Sources and specs

A source is an encoded file (`{ kind: 'bytes', bytes, name }`) or decoded samples (`{ kind: 'pcm', pcm, label }`). The consumer reads files through `ctx.fs`, so providers never resolve workspace paths, and browser captures arrive as decoded samples. Every limit travels in the request spec (`AudioAnalysisSpec`: `maxDurationMs`, `silenceThresholdDb`, `clipLevel`, `frameMs`, `maxEvents`; `TranscriptionSpec`: `maxDurationMs`, `maxTranscriptChars`, `language`), so the consumer's `Config` owns every tunable. Audio past `maxDurationMs` is not decoded and the result sets `truncated`; the seam cuts transcript text at `maxTranscriptChars`.

## Selection

Selection runs at call time and never depends on registration order. A configured id (`analysisProvider`, `transcriptionProvider`) must be registered (`AUDIO_PROVIDER_CONFIGURED_MISSING`) and usable (`AUDIO_PROVIDER_CONFIGURED_UNAVAILABLE`). Without one, exactly one usable provider must exist (`AUDIO_PROVIDER_UNAVAILABLE`, `AUDIO_PROVIDER_AMBIGUOUS`). `canTranscribe()` answers whether a transcription would reach a provider, so a consumer can report that none is configured without failing a whole call.

## Errors

`AudioError` carries `AUDIO_DUPLICATE_PROVIDER`, the four selection codes, `AUDIO_UNSUPPORTED_FORMAT` (a WAV codec the TypeScript decoder does not read, which the local provider hands to ffmpeg), `AUDIO_INVALID_FILE`, `AUDIO_DECODER_UNAVAILABLE` (ffmpeg or whisper.cpp missing), `AUDIO_DECODER_FAILED`, `AUDIO_TRANSCRIPTION_FAILED`, and `AUDIO_ABORTED`.

## Browser capture

`tool-browser` installs an idle audio tap in every frame of the agent browser. It records only during one `audio_browser_listen` call, for that call's bounded `durationMs`, and hears what the page sends to its output after the page's own gain. Raw samples and bytes never enter the model context: the tools return text summaries and a JSON copy of the structured result, which the session log records.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxaudio--audioruntime"></a>

### `ctx.audio` — `AudioRuntime`

The audio service, registered as `ctx.audio`.

Selection, resolved at execution time and never order-dependent:

- a configured id that is registered and `available()` → that provider;
- a configured id not registered → `AUDIO_PROVIDER_CONFIGURED_MISSING`;
- a configured id registered but unavailable → `AUDIO_PROVIDER_CONFIGURED_UNAVAILABLE`;
- no id configured and exactly one usable provider → that provider;
- no id configured and several usable providers → `AUDIO_PROVIDER_AMBIGUOUS`;
- no id configured and no usable provider → `AUDIO_PROVIDER_UNAVAILABLE`.

```ts cordis-catalog
/**
 * Register an analysis provider. Throws {@link AudioError} `AUDIO_DUPLICATE_PROVIDER` when its id is taken.
 * @param provider - the provider; its `id` is the registry key.
 * @returns the disposer that unregisters it; it is also disposed with the calling fiber.
 */
registerAnalysisProvider(provider: AudioAnalysisProvider): () => void

/**
 * Register a transcription provider. Throws {@link AudioError} `AUDIO_DUPLICATE_PROVIDER` when its id is taken.
 * @param provider - the provider; its `id` is the registry key.
 * @returns the disposer that unregisters it; it is also disposed with the calling fiber.
 */
registerTranscriptionProvider(provider: AudioTranscriptionProvider): () => void

/**
 * Whether a transcription would find a provider now, under the selection rules above.
 * @returns true when {@link transcribe} would reach a provider.
 */
canTranscribe(): boolean

/**
 * Metadata and signal metrics of one source, from the selected analysis provider.
 * @param source - the audio.
 * @param spec - limits and thresholds.
 * @param signal - cancellation.
 * @returns the inspection.
 */
async inspect(source: AudioSource, spec: AudioAnalysisSpec, signal?: AbortSignal): Promise<AudioInspection>

/**
 * Labelled event segments of one source, from the selected analysis provider.
 * @param source - the audio.
 * @param spec - limits and thresholds.
 * @param signal - cancellation.
 * @returns the events.
 */
async detectEvents(source: AudioSource, spec: AudioAnalysisSpec, signal?: AbortSignal): Promise<AudioEvents>

/**
 * Timed transcript of one source, from the selected transcription provider, with its text capped at
 * `spec.maxTranscriptChars`.
 * @param source - the audio.
 * @param spec - limits and language.
 * @param signal - cancellation.
 * @returns the transcript.
 */
async transcribe(source: AudioSource, spec: TranscriptionSpec, signal?: AbortSignal): Promise<Transcript>
```

Source: [`packages/audio/audio/src/index.ts`](../../packages/audio/audio/src/index.ts)
<!-- END GENERATED cordis-surface -->
