# Agent Note: Executable lookup in batches

Status: implemented

## Problem

Startup waits while `lsp-defaults` looks for its optional language servers on `PATH`. Windows tries every `PATHEXT` extension in every directory, so an absent server costs over a thousand file checks on a long `PATH`. The checks ran one at a time, and the servers were looked up one after another.

## Decision

`resolveExecutable` removes repeated candidates and checks the rest in batches of 64. The checks inside a batch run concurrently, batches run in order, and the first match in `PATH` order wins. `lsp-defaults` looks up its optional servers concurrently.

## Consequences

The selected executable is the same one as before. A lookup may check up to 63 candidates that follow the match. Cancellation is observed between batches instead of between candidates.

## Alternatives considered

Checking every candidate at once was rejected because a match usually appears early and the remaining checks would be wasted. Caching results across launches was rejected because an executable installed or removed between launches would be reported wrongly.
