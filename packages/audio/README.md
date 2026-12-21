---
description: "Package map for the audio capability family: the ctx.audio service, its providers, and the model-facing audio tools."
kind: "package-group"
---

# audio/ — audio capability family

## Summary

The `audio/` packages let the agent measure, segment, and transcribe audio files, and listen to what a page in the agent browser plays. Analysis runs locally with no key; transcription uses whisper.cpp when a model is configured, or an OpenAI-compatible endpoint when that provider is enabled. The seam's vocabulary and selection rules are in [the audio subsystem page](../../docs/subsystems/audio.md).

## Table of Contents

- [Packages](#packages)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [`audio/`](audio/README.md) | Audio service: analysis and transcription through interchangeable providers, one selection and error policy | `ctx.audio` |
| [`audio-local/`](audio-local/README.md) | Decodes WAV in TypeScript and other formats through ffmpeg, measures and segments audio, transcribes with whisper.cpp | registers on `ctx.audio` |
| [`audio-remote/`](audio-remote/README.md) | Transcribes through an OpenAI-compatible endpoint when a key is configured; its bundle row ships disabled | registers on `ctx.audio` |
| [`tool-audio/`](tool-audio/README.md) | Exposes `audio_inspect`, `audio_events`, `audio_transcribe`, and `audio_browser_listen` to the model | registers on `ctx.tools` |

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Design and progress: [docs/audio-engine-PROGRESS.md](../../docs/audio-engine-PROGRESS.md).

</details>
