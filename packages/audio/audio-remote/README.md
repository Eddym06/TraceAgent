---
description: "The remote transcription provider for ctx.audio: an OpenAI-compatible /audio/transcriptions endpoint with timed segments, used only when a key is configured."
kind: "package-reference"
---

# @eddym06/traceagent-audio-remote

## Summary

Registers the transcription provider `remote` with `ctx.audio`. It posts the audio to an OpenAI-compatible `/audio/transcriptions` endpoint with `response_format: verbose_json` and segment timestamps, and returns timed segments with a confidence derived from each segment's average log probability. It is usable only when an API key is configured, and the base bundle ships its row disabled, so no audio leaves the machine unless the user turns it on.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Enable the `audio-remote` row in the profile's `cordis.patch.yml`. When the local whisper.cpp provider is also usable, pin one with the seam's `transcriptionProvider`.

```yaml
- id: audio-remote
  disabled: false
```

| Field | Default | Meaning |
|---|---|---|
| `apiKey` | `OPENAI_API_KEY` from the launch environment | API key; empty leaves the provider unavailable |
| `baseUrl` | `https://api.openai.com/v1` | Endpoint base; `/audio/transcriptions` is appended, and the key is sent only there |
| `model` | `whisper-1` | Transcription model |
| `maxUploadBytes` | `25000000` | Largest upload; larger audio fails before any request |
| `requestTimeoutMs` | `120000` | Longest request |

An encoded file is sent as it is; decoded samples, such as a browser capture, are cut to `maxDurationMs` and sent as 16-bit WAV.

**Runtime invariant:** No companion is published: each call is one request that keeps no state.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through [tool-audio](../tool-audio/README.md).

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **An encoded file is not cut to `maxDurationMs`**: the provider sends the file whole, bounded by the tool's `maxFileBytes` and this provider's `maxUploadBytes`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Design and progress: [docs/audio-engine-PROGRESS.md](../../../docs/audio-engine-PROGRESS.md).

</details>
