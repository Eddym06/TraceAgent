---
description: "The model-facing audio tools: audio_inspect, audio_events, audio_transcribe, and audio_browser_listen, which records a bounded clip of what the agent browser's page plays."
kind: "package-reference"
---

# @eddym06/traceagent-tool-audio

## Summary

Lets the agent hear. `audio_inspect` measures a file (format, duration, RMS and peak in dBFS, silence at the start and end, clipping, dominant frequency, band energy), `audio_events` splits it into timed segments (silence, tone with its frequency, speech, noise, sound), `audio_transcribe` returns timed text from the configured transcription provider, and `audio_browser_listen` records what the page open in the agent browser plays for a bounded time and analyses it in the same call. All four are deferred: they cost nothing per turn until the agent enables them with `enable_tools`.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount it with `@eddym06/traceagent-audio` and a provider such as `@eddym06/traceagent-audio-local`, and list the four tool names in the tool registry's `defer`.

| Field | Default | Meaning |
|---|---|---|
| `maxFileBytes` | `100000000` | Largest audio file read |
| `maxDurationMs` | `600000` | Audio after this is not analysed or transcribed; the result says so |
| `silenceThresholdDb` | `-60` | RMS level under which a frame is silence |
| `clipLevel` | `0.999` | Linear level at which a sample is clipped |
| `frameMs` | `50` | Analysis frame length |
| `maxEvents` | `40` | Most segments or clipping runs listed |
| `maxTranscriptChars` | `20000` | Most transcript characters returned |
| `defaultListenMs` | `3000` | Recording length when a listen call gives none |
| `maxListenMs` | `15000` | Longest recording one listen call may ask for; a longer request fails |
| `listenGraceMs` | `10000` | Time the page has beyond the recording to return it |
| `maxSavedClips` | `10` | Browser clips kept as WAV files; older ones are deleted |

`audio_browser_listen` uses `ctx.browser` when the composition mounts it, and the audio tap `tool-browser` installs in every frame: it hears every Web Audio node connected to the page's output (after the page's own gain, so a page that mutes itself is silent) and every playing, unmuted `<audio>` or `<video>` element. Each listen is one explicit call with a bounded `durationMs`; nothing records between calls. With `saveClip: true` the recording is written as a WAV file in a temporary folder that is removed when the plugin scope ends, and its path is returned for the other tools.

**Runtime invariant:** No companion is published: the tools keep only the saved-clip list, which belongs to one plugin scope and is removed with it.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_AUDIO` order.

##### Audio tools guidance

```markdown
## Audio tools
To check sound, use the audio tools instead of guessing from code: audio_inspect gives a file's format, duration, loudness (RMS and peak in dBFS), silence at the start and end, clipping, dominant frequency, and energy per band; audio_events splits a file into timed segments labelled silence, tone (with its frequency), speech, noise, or sound; audio_transcribe returns timed text when a transcription provider is configured; audio_browser_listen records what the page open in the agent browser plays for durationMs and analyses it in the same call, so you can confirm that a game, player, or alert really makes sound and is not distorted. A page can only play sound after a click or key press reaches it (autoplay policy): interact with the page first, then listen.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`tool-audio` schemas](../../../docs/tool-catalog.md#eddym06traceagent-tool-audio): `audio_inspect` and `audio_events` take `path`, `audio_transcribe` takes `path` and `language`, and `audio_browser_listen` takes `durationMs`, `transcribe`, and `saveClip`. The four tools are deferred, so until `enable_tools` enables them the model sees only their one-line summaries in the `enable_tools` description.

#### Token effect

No schema cost until enabled; then a fixed schema cost per enabled tool.

#### KV Cache effect

Prefix-stable while the enabled set remains unchanged.

### Tool results

#### What the model sees

Plain text, one fact per line, with a JSON copy of the structured result in the value for presenters; raw audio never reaches the model. When nothing sounds, the result says so and names the likely cause: a suspended `AudioContext` (the autoplay policy, until a click or key press reaches the page), a page that loaded before the tap, or a page with no audio output at all. A listen to a page that plays a tone reads like this.

##### audio_browser_listen result

```markdown
Listened to http://localhost:5173/ for 500 ms (2 audio contexts, 1 playing media element).
Sound: yes, RMS -16.0 dBFS, peak -12.0 dBFS, from 100 ms to 500 ms.
Level: RMS -16.0 dBFS, peak -12.0 dBFS
Silence: 100 ms at the start, 0 ms at the end, 20% of the frames
Clipping: none
Dominant frequency: 880.0 Hz
Bands: <250 Hz 0%, 250 Hz–2 kHz 100%, 2–6 kHz 0%, >6 kHz 0%
Segments:
0 ms–100 ms silence
100 ms–500 ms tone 880.0 Hz, -15.1 dBFS
```

#### Token effect

Data-dependent and bounded by `maxEvents` and `maxTranscriptChars`.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Only the main frame is heard**; audio played inside an iframe is not captured.
- **No Web card yet**: the result shows as text. A compact card with a waveform, key metrics, and a folding transcript is pending ([progress](../../../docs/audio-engine-PROGRESS.md)).

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Design and progress: [docs/audio-engine-PROGRESS.md](../../../docs/audio-engine-PROGRESS.md).

</details>
