# Agent Note: In-place undo matches the checkpoint root by canonical identity

Status: implemented

## Problem

`revertFiles` located the checkpoint root by comparing `resolve(candidate.root)` with `resolve(plan.physicalRoot)`. That is a comparison of spellings, not of directories: a Windows temp path reaches the caller as the 8.3 short form (`C:\Users\RUNNER~1\AppData\Local\Temp\...`) while the manifest recorded the long form at capture time. The two never match, so every undo refused with `checkpoint <id> does not cover <root>` — which is what the Windows leg of `checkpoint-cross-platform` reported.

## Decision

Both sides are canonicalized with `realpathSync.native` before comparing. A root that cannot be canonicalized — the directory is gone — falls back to `resolve`, so a genuinely unrelated root still refuses with the same message.

## Alternatives considered

**Record the short form at capture time.** Rejected: the store cannot know which spelling a caller will use later, and the long form is the one a person reads in a log.

**Compare case-insensitively on Windows only.** Rejected: it addresses the case difference and not the short-name difference, which is the actual failure.

## Consequences

Undo now treats a link, a short name, and a differently cased spelling as the same directory, which is what a caller means by "the workspace". The comparison runs once per undo request, so the synchronous call is acceptable next to the asynchronous file work around it.
