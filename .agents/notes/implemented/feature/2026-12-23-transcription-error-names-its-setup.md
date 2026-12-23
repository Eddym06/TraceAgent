# Agent Note: audio_transcribe says how to turn transcription on

Status: implemented

## Problem

A default installation has no transcription provider: whisper.cpp needs a model file and the remote provider is off. `audio_transcribe` then answered "no usable audio transcription provider is registered", so the agent could only repeat that something was missing.

## Decision

When no provider is usable, `audio_transcribe` and `audio_browser_listen` name the two settings that turn it on: `whisperModel` of audio-local, or the audio-remote plugin with a key. Every other failure keeps its own message.

## Alternatives considered

**Put the text in the `ctx.audio` seam.** Rejected: the seam does not know which providers a product ships.

## Consequences

The tool names two shipped providers. A new provider in the base bundle should be added to that sentence.
