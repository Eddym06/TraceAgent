# Agent Note: the desktop app says that it cannot dictate

Status: implemented

## Problem

The Dictate button uses the browser's Web Speech API. Electron exposes the constructor, but the speech service behind it answers only Google's own browsers, so in the desktop app every run ends in an error. The button then said "Microphone access was denied" or "Dictation stopped unexpectedly", and a person would look for a permission that is not the cause. A computer without a microphone got the same text about denied access.

## Decision

Inside the desktop app the button does not start the engine. It says that the app cannot dictate yet and names the dictation of the system, which writes into the composer: Win+H on Windows and the microphone key on a Mac. In a browser, a missing microphone has its own message.

## Alternatives considered

**Hide the button in the desktop app.** Rejected: the person would not learn that the system's dictation works there.

**Ship a speech model or call a paid service.** Not decided here: it adds a large download or a second key, and is a product choice.

## Consequences

Dictation in Chrome and Edge is unchanged. When the app gains its own transcription, `inDesktopApplication` in `speech.ts` is the one place to change.
