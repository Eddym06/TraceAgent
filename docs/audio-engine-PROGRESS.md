---
description: "Progress tracker for the audio-engine branch: the design of the ctx.audio capability seam from ROADMAP-FUTURO.md section 2, which parts are done, and what is left, so another agent can continue the work."
kind: "guide"
---

# audio-engine progress

This page tracks the audio analysis engine (`ctx.audio`) that Eddy asked for on 2026-12-21, from section 2 of `ROADMAP-FUTURO.md`. Work happens on the branch `audio-engine`; the result is a draft PR that is never merged without Eddy's word. Update this page in the same commit that finishes a part: move the part to **Done** with its commit, so no other agent repeats it.

## Rules for whoever continues

- Mark a part **In progress** here (commit and push) before you start it, and **Done** with the commit hash when it lands.
- Repo rules from `AGENTS.md` apply: 100% per-file coverage on `packages/*/*/src`, an Agent Note for the change (`.agents/notes/implemented/feature/2026-12-21-audio-engine.md`), no Chinese, no hand edits of `THIRD_PARTY_NOTICES.md`, `lib/` or `dist/`, no hardcoded tunables (every limit is a `Config` field), no change to `agent-loop`.
- New packages follow the checklist in `docs/ultraupgrate-tools-PROGRESS.md` (install, `gen-tsconfig-paths`, catalogs, presets, bundles, checkpoint policy, persona line, snapshots).
- Never commit an API key. The remote provider reads its key from the launch environment or from `cordis.yml`.

## Design

Section 2 of the roadmap fixes the seam layout. The decisions below fill the parts it leaves open.

### Packages

| Package | Role |
|---|---|
| `@eddym06/traceagent-audio` (`packages/audio/audio`) | Service Definition `ctx.audio`: the request and result types, the `AudioError` codes, and two provider registries (analysis, transcription) with the same execution-time selection rules as `ctx.web` (configured id, else the single usable provider). |
| `@eddym06/traceagent-audio-local` (`packages/audio/audio-local`) | Provider `local`, no API key. Decodes WAV (PCM 8/16/24/32-bit, float 32/64, `WAVE_FORMAT_EXTENSIBLE`) in TypeScript. Other containers (`.mp3`, `.m4a`, `.ogg`, `.flac`, `.webm`) go through `ffmpeg` when `ffmpegCommand` resolves; without it those formats fail with a clear `AUDIO_DECODER_UNAVAILABLE`. Signal metrics, event detection, and optional `whisper.cpp` transcription (`whisperCommand` + `whisperModel`). |
| `@eddym06/traceagent-audio-remote` (`packages/audio/audio-remote`) | Transcription provider `remote` for an OpenAI-compatible `/audio/transcriptions` endpoint (`baseUrl`, `model`, key from `apiKey` or `OPENAI_API_KEY` in the launch environment). Usable only when a key is set. |
| `@eddym06/traceagent-tool-audio` (`packages/audio/tool-audio`) | Consumer: the model-facing tools, all listed in `tools.defer`. |

### What the service takes and returns

- A source is bytes plus a file name (`{ kind: 'bytes', bytes, name }`) or decoded samples (`{ kind: 'pcm', pcm, label }`). The tool reads the file through `ctx.fs` with the `maxFileBytes` limit, so providers never touch the workspace and work the same on a remote filesystem. Browser captures arrive as `pcm`.
- `inspect(source, spec)` returns metadata (container, codec when ffmpeg names it, sample rate, channels, duration) and metrics: RMS and peak in dBFS, leading and trailing silence, silent share, clipping runs, dominant frequency, and energy share per band (sub-bass < 250 Hz, low-mid 250–2000 Hz, high-mid 2000–6000 Hz, high > 6000 Hz).
- `detectEvents(source, spec)` splits the signal into frames (`frameMs`) and labels each one `silence`, `tone` (one strong spectral peak), `speech` (energy in the 300–3400 Hz band with syllable-rate modulation), `noise` (flat spectrum), or `sound` (anything else); clipped frames are marked. Neighbouring frames with the same label merge into segments `{ kind, startMs, endMs, frequencyHz?, clipped }`. It is a heuristic classifier with no model weights; the Agent Note says so.
- `transcribe(source, spec)` returns `{ language?, segments: [{ startMs, endMs, text, confidence? }], text, truncated }`, capped at `maxTranscriptChars`.
- Raw bytes and samples never enter the model context; the tools return the structured summary, which is what the session log records (Model-visible ⟺ logged).

### Tools

| Tool | What it does |
|---|---|
| `audio_inspect` | Metadata and metrics of one audio file. |
| `audio_events` | The labelled segments of one audio file (Phase D). |
| `audio_transcribe` | Timestamped transcript of one file through the selected transcription provider. |
| `audio_browser_listen` | Records `durationMs` (capped by `maxListenMs`) of the audio the page in the agent browser plays, then returns inspect metrics and events for it, and says plainly when nothing sounded or when the page's `AudioContext` is still suspended by the autoplay policy. With `transcribe: true` it also transcribes the clip. With `saveClip: true` it writes the clip as a WAV file the other tools can read; clips are deleted when the session's plugin scope ends. |

Every limit (`maxFileBytes`, `maxDurationMs`, `maxListenMs`, `maxTranscriptChars`, `silenceThresholdDb`, `clipLevel`, `frameMs`, `maxEvents`, `ffmpegCommand`, `whisperCommand`, `whisperModel`) is a `Config` field.

### Browser capture

The capture lives with `tool-browser`, which owns Chromium. `tool-browser` adds one more init script (`page/audio-tap.ts`) to every browser session. It does nothing until asked: it wraps `AudioNode.prototype.connect` and `disconnect` so that every node that feeds an `AudioDestinationNode` also feeds a silent tap in the same `AudioContext`. `window.__taAudio.capture(ms)` then records those taps, plus `captureStream()` of every playing, unmuted `<audio>` or `<video>` element, for exactly `ms` milliseconds, and returns a mono mix at one sample rate. Sound that the page mutes with its own gain node is silence to the tap, because the tap sits after the page's gain. There is no continuous or hidden recording: each capture is one explicit tool call with a bounded duration, and it goes through `tools/pre-execute` like any tool. `tool-audio` reaches the page through `ctx.browser` only when that service is mounted; without it `audio_browser_listen` says the browser is not available.

## Done

| Part | Commit |
|---|---|
| Design (this page) | `1cd8f9f` |
| Seam `ctx.audio` (`packages/audio/audio`) and the `local` provider (`packages/audio/audio-local`): WAV decoder, metrics, event segments, ffmpeg decoding, whisper.cpp transcription, 100% coverage, real-ffmpeg FLAC test when ffmpeg is installed | `a2eabed` |
| Phase B: audio tap in `tool-browser` (`src/page/audio-tap.ts`, added to every browser session) with a Node test over a simulated Web Audio graph; `tool-audio` with `audio_inspect`, `audio_events`, `audio_transcribe`, `audio_browser_listen`, limit tests, 100% coverage | `7611853` |
| Wiring: `audio`, `audio-local`, `tool-audio` rows in the base bundle and the four agent presets (disabled in the web-app plane), the four tools in `tools.defer`, catalogs, subsystem page `docs/subsystems/audio.md`, persona line, checkpoint policy, Agent Note | `29ef86d` |
| Phase C remote: `audio-remote` (OpenAI-compatible `/audio/transcriptions`, base-bundle row disabled), `tool-audio` no longer imports `tool-browser` at runtime, headless session snapshots refreshed for the audio section and schemas | `36e4a82` |

## In progress

Nothing. The draft PR is #46; it is not merged without Eddy's word.

## Snapshot lanes

After merging main with #47, the four audio tools are deferred in the base, headless and web-app bundles like the other specialized tools, and every session and SDK snapshot passes locally (124 of 133; 2 skipped). The 7 ACP scenarios that still fail locally print a local-only `config_option_update` line and fail the same way on main, so this branch leaves them alone.

## Pending, in this order

1. A Chromium integration test for `audio_browser_listen` (an `OscillatorNode` page heard, then the same page muted by its own gain): written as `packages/browser/tool-browser/tests/audio-listen.spec.ts` on the branch `test/audio-listen-chromium`. This container has no Chromium, so it runs only in CI, in the coverage jobs, next to `mute.spec.ts`.
2. Phase D (UI part): a compact Web card with waveform, key metrics, and a folding transcript.

## Phase D: Web card (done on branch `feat/audio-web-card`, draft PR)

Decisions (chosen here; the roadmap leaves them open):

- The four audio tools add a compact `presentationMeta` to their results: levels (RMS, peak, clipped samples, dominant frequency), up to the listed segments (start, end, kind, tone frequency), and up to the transcript segments. The model still reads only the text; the card reads only the meta.
- The card draws the segments as a timeline bar (one coloured span per segment kind) instead of a sample waveform, because the tools return segments and levels, not samples, and a waveform would need a new, larger payload.
- `ui-tool` gets an `audio` card field on `ToolRow` and an `audio-row` toolview for the four tools, with en and es labels.

Steps (all done):

1. `tool-audio`: `audioCardMeta` builder and `presentationMeta` on the four tools, with tests.
2. `ui-tool`: `audio-card-model.ts` (validates the meta), `AudioCard.tsx` and its CSS module, the `audio` field on `ToolRow`, `audio-row.tsx`, locale keys, tests at 100%.
3. Regenerate the client and Cordis catalogs; Agent Note; draft PR.
