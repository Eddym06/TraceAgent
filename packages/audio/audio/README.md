---
description: "The audio analysis service (ctx.audio): how deployments and plugin authors measure, segment, and transcribe audio through interchangeable providers, with one selection policy and error vocabulary."
kind: "package-reference"
---

# @eddym06/traceagent-audio

## Summary

`ctx.audio` measures audio (duration, levels, silence, clipping, dominant frequency, band energy), splits it into labelled segments (silence, tone, speech, noise, other sound), and transcribes speech with timestamps, without tying callers to one backend. It holds two provider registries, analysis and transcription, and selects a provider for each call. The service reads no files and starts no programs; the shipped `tool-audio` tools read files through `ctx.fs` and pass the bytes in.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Load the service and at least one provider, then call `ctx.audio.inspect()`, `ctx.audio.detectEvents()`, or `ctx.audio.transcribe()`.

```yaml
- name: '@eddym06/traceagent-audio'
- name: '@eddym06/traceagent-audio-local'
```

| Field | Default | Meaning |
|---|---|---|
| `analysisProvider` | (unset) | Pinned analysis provider id; unset auto-selects when exactly one is usable |
| `transcriptionProvider` | (unset) | Pinned transcription provider id; unset auto-selects when exactly one is usable |

A source is either an encoded file (`{ kind: 'bytes', bytes, name }`) or decoded samples (`{ kind: 'pcm', pcm, label }`), such as a browser capture. Every limit (`maxDurationMs`, `silenceThresholdDb`, `clipLevel`, `frameMs`, `maxEvents`, `maxTranscriptChars`) travels in the request's spec, so the caller's `Config` owns it. `canTranscribe()` tells a caller whether a transcription would reach a provider. The seam cuts transcript text at `maxTranscriptChars` and sets `truncated`.

Selection runs at call time and never depends on registration order: a configured id must be registered and usable (`AUDIO_PROVIDER_CONFIGURED_MISSING`, `AUDIO_PROVIDER_CONFIGURED_UNAVAILABLE`); without one, exactly one usable provider must exist (`AUDIO_PROVIDER_UNAVAILABLE`, `AUDIO_PROVIDER_AMBIGUOUS`). Providers report decoding and transcription failures as `AudioError` with the codes listed on the class.

**Runtime invariant:** No companion is published: the service only keeps two provider maps whose entries are registered and removed through effects, so there is no relationship that independent observations could see diverge.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through [tool-audio](../tool-audio/README.md), which renders the results. Raw bytes and samples never reach the model.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No fallback between transcription providers** — a deployment with both a local and a remote provider usable pins one with `transcriptionProvider`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Design and progress: [docs/audio-engine-PROGRESS.md](../../../docs/audio-engine-PROGRESS.md).

</details>
