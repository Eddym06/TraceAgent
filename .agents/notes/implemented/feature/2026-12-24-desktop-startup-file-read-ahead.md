# Agent Note: Desktop startup file read-ahead

Status: implemented

## Problem

The first open of a runtime file that Windows has not opened since it was written costs milliseconds. The Host opens about 1,300 files one at a time, so a first launch after an install or update spent about 8 seconds inside `open` and `read`.

## Decision

Packaging launches the runtime once under a recorder and stores the opened files, their package manifests, native libraries beside loaded addons, and first-page assets in `startup-files.json`. Electron reads every listed file with 16 threads as soon as it owns the single-instance lock, while it initializes. The Host starts while the startup page loads instead of after it. A missing list or file only loses the time saving.

## Consequences

Packaging launches the Host one more time. Every launch reads about 30 MB ahead, which is redundant when Windows already has the files cached. External plugins are not listed, so their first open is still slow. A Host that fails early now fails while the loading page is still loading, and the error is shown once both settle.

## Alternatives considered

Worker threads inside the Host were rejected because they start later than Electron. A list learned from the previous launch was rejected because the launch after an update is the slow one. Merging the runtime into one archive would also remove the opens, but needs a custom module resolver.
