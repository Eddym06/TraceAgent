---
description: "The local audio provider for ctx.audio: WAV decoding and signal analysis in TypeScript, ffmpeg for compressed formats, and optional whisper.cpp transcription, with no API key."
kind: "package-reference"
---

# @eddym06/traceagent-audio-local

## Summary

Registers the analysis provider `local` and the transcription provider `local` with `ctx.audio`. Analysis needs no key and, for WAV, no program: decoding, levels, silence, clipping, a Hann-windowed spectrum, band energy, and event segments run in TypeScript. Other formats (`.mp3`, `.m4a`, `.ogg`, `.flac`, `.webm`, and WAV codecs such as A-law) are decoded by ffmpeg. Transcription runs whisper.cpp's command-line program and is available only when a model file is configured.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount it beside `@eddym06/traceagent-audio` and a subprocess provider.

| Field | Default | Meaning |
|---|---|---|
| `ffmpegCommand` | `['ffmpeg']` | ffmpeg's argv prefix, for formats other than PCM or float WAV |
| `whisperCommand` | `['whisper-cli']` | whisper.cpp's command-line program argv prefix |
| `whisperModel` | empty | Path of a whisper.cpp ggml model; empty leaves local transcription unavailable |
| `commandTimeoutMs` | `300000` | Longest run of ffmpeg or whisper.cpp |
| `graceMs` | `2000` | Termination grace for those programs |
| `toneShare` | `0.5` | Share of a frame's power near its peak at which the frame is a tone |
| `noiseFlatness` | `0.35` | Spectral flatness at which a frame is noise |
| `speechShare` | `0.6` | Share of power in 300–3400 Hz at which a frame may be speech |
| `speechModulationDb` | `3` | Level spread a voice-band run needs to count as speech |

Without ffmpeg, a compressed file fails with `AUDIO_DECODER_UNAVAILABLE` and a message that names the command tried; WAV keeps working.

**Runtime invariant:** No companion is published: each call decodes and measures its own input and keeps no state between calls.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

- `wav.ts` reads RIFF/WAVE: integer PCM 8/16/24/32-bit, float 32/64-bit, and `WAVE_FORMAT_EXTENSIBLE`. A streamed file whose data size is larger than the file is read up to its last whole frame. Another WAV codec raises `AUDIO_UNSUPPORTED_FORMAT`, which sends the file to ffmpeg.
- `dsp.ts` mixes channels to mono for levels and spectrum (clipping is counted per channel), cuts frames of `frameMs`, and takes a Hann-windowed power spectrum of each frame zero-padded to a power of two. The dominant frequency is the parabolic-interpolated peak above 20 Hz of the summed spectrum of the non-silent frames. Each frame is labelled `silence`, `tone`, `noise`, `speech`, or `sound` from its level, peak share, spectral flatness, and voice-band share; a voice-band run whose levels vary less than `speechModulationDb` becomes `sound`; neighbouring frames with the same label (and, for tones, peaks within 3 %) merge into one segment.
- `external.ts` runs ffmpeg (`-c:a pcm_f32le -f wav`) and whisper.cpp (`-oj`, 16 kHz mono 16-bit input) in a private temporary folder removed after each call, through `ctx.subprocess` with the host-binary containment.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through [tool-audio](../tool-audio/README.md).

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The event labels are a heuristic classifier**, not a trained model: they separate tones, flat noise, and voice-band audio with syllable-rate swings well, and label music with many instruments as `sound`.
- **Transcription needs whisper.cpp and a model file** installed by the user; the package downloads nothing.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Design and progress: [docs/audio-engine-PROGRESS.md](../../../docs/audio-engine-PROGRESS.md).

</details>
