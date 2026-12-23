# Agent Note: Audio engine (ctx.audio)

Status: implemented

## Problem

The agent cannot hear. When it builds a game, a player, an alarm, or a voice feature, it can only read the code that should make sound; it cannot tell whether the page is silent, whether the sound clips, or what a voice note says. `ROADMAP-FUTURO.md` section 2 asked for an audio analysis engine that works on local files and on what a page in the agent browser plays, as a capability seam reached through `enable_tools`, with no change to the agent loop and no heavy native dependency in the core.

## Decision

### One seam, two registries

`@eddym06/traceagent-audio` registers `ctx.audio` with two provider registries, analysis and transcription, and the same execution-time selection rules as `ctx.web`: a configured id must exist and be usable, otherwise exactly one usable provider must exist. Analysis and transcription have separate registries because they change for different reasons (local arithmetic against a model with a key), and a deployment pins the transcription provider without touching analysis. A source is either encoded bytes with a file name or decoded samples. The consumer reads files through `ctx.fs`, so providers never resolve workspace paths and a remote filesystem works unchanged. Every limit travels in the request spec and comes from the consumer's `Config`. The seam cuts transcript text at `maxTranscriptChars`. The seam also owns the 16-bit WAV writer that providers and consumers share.

### A keyless local provider

`@eddym06/traceagent-audio-local` decodes WAV (integer PCM 8/16/24/32, float 32/64, `WAVE_FORMAT_EXTENSIBLE`) in TypeScript and hands every other format, and other WAV codecs, to ffmpeg through `ctx.subprocess` in a private temporary folder. Metrics are computed over the mono mix (clipping per channel): RMS and peak in dBFS, leading and trailing silence and the silent share by frame, clipping runs, the parabolic-interpolated dominant frequency of the summed Hann-windowed spectrum of the non-silent frames, and energy share in four bands. Event segments come from a frame classifier (silence, one strong peak as a tone, flat spectrum as noise, voice-band energy with syllable-rate level changes as speech, the rest as sound) whose thresholds are `Config` fields; neighbouring frames merge, and tones split by note. Transcription runs whisper.cpp's command-line program on a 16 kHz mono WAV the provider writes, and is available only when `whisperModel` names a model file, so nothing is downloaded.

### Remote transcription

`@eddym06/traceagent-audio-remote` registers the transcription provider `remote`, which posts the audio to an OpenAI-compatible `/audio/transcriptions` endpoint with `verbose_json` and segment timestamps and maps each segment's average log probability to a confidence. It is usable only with a key (`apiKey`, else `OPENAI_API_KEY` from the launch environment), sends the key only to the configured endpoint, and its base-bundle row ships disabled so audio never leaves the machine unless the profile enables it.

### Hearing the browser

`tool-browser` adds one idle init script to every browser session. It wraps `AudioNode.prototype.connect` and `disconnect` so every node that feeds an `AudioDestinationNode` also feeds a silent `ScriptProcessorNode` tap in the same context, and it marks media elements the page routes into Web Audio. `window.__taAudio.capture(ms)` records the taps, plus `captureStream()` of playing, unmuted media elements the page did not route, for exactly `ms`, and returns one mono mix and how many contexts were running or suspended. The tap sits after the page's own gain, so a page that mutes itself is silent to it. `audio_browser_listen` calls the capture with a bounded `durationMs`, analyses the clip through `ctx.audio`, and explains silence: a suspended context (autoplay policy) or a page with no audio output. It only calls the tap, so `tool-audio` has no runtime import from `tool-browser` and loads in compositions without a browser. A saved clip goes to a temporary folder removed with the plugin scope.

### Tools

`@eddym06/traceagent-tool-audio` registers `audio_inspect`, `audio_events`, `audio_transcribe`, and `audio_browser_listen`, all listed in `tools.defer`, with one system prompt section. Results are plain text for the model plus a JSON copy of the structured result in the value (non-finite levels as `null`), so a later Web card can render them without parsing text.

## Alternatives considered

- **Chromium tab capture (`getDisplayMedia` with `preferCurrentTab`, or the extension tab-capture API).** It needs launch flags or an extension and a user gesture, and it captures the tab after mute and volume, which the agent browser's live view can change. The Web Audio tap needs neither and hears exactly what the page sends to its output.
- **A WebAssembly or native decoder in the core.** It would add a heavy dependency for formats ffmpeg already reads; WAV stays dependency-free and other formats degrade to a clear `AUDIO_DECODER_UNAVAILABLE`.
- **A trained sound classifier.** It needs model weights and a runtime. The heuristic classifier answers the roadmap's questions (did it sound, is it a tone at which frequency, is it speech, is it clipped) with no download; its limits are in the package README.
- **Free-form structured values.** Tool output schemas only accept closed objects, so the structured result travels as JSON text.

## Consequences

- Phase D's Web card came later: the four tools return a compact `presentationMeta` (levels, segments, transcript) and `ui-tool` draws it as an audio card with a segment timeline, not a sample waveform, because the tools carry no samples. The model still reads only the text.
- The tap script is covered by a Node test over a simulated Web Audio graph and by `tool-browser/tests/audio-listen.spec.ts`, which plays an `OscillatorNode` tone in real Chromium in CI and then the same tone through a zero gain.
- The audio tools are deferred, so sessions that never enable them pay only the `enable_tools` summary lines and the guidance section.
- Only the main frame is captured; audio played inside an iframe is not heard.
