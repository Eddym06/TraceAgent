# Agent Note: Path tools, several edits per file, and `run_tests`

Status: implemented

## Problem

The file tools could create, edit, and delete a single file, and nothing else. Renaming or moving a file, copying a tree, creating a directory, or asking what a path is all went through the shell (`mv`, `cp`, `mkdir`, `ls`). A shell move is invisible to the change journal, so Undo could not restore it, and on Windows the quoting of those commands was a common source of failed calls.

`multi_file_edit` rejected two entries for the same file, so a change that touched one file in two places needed a second call, and it reported a failure without saying which entry caused it.

Running tests meant a shell call that printed every passing test, filling the context to reveal one failure.

## Decision

### Directory primitives in the filesystem service

`FileSystem` gained `makeDir` and `removeDir`. Both default to `FS_UNSUPPORTED`, so a backend that cannot do them (the E2B provider today) fails with a typed code. `fs-local` implements them, `makeDir` idempotently and `removeDir` for an empty directory only, and `fs-sandbox` fences both by the per-call policy exactly as it fences writes.

### Moves and copies reuse the byte primitives

`move_file` and `copy_file` read with `readBytes`, write with `writeBytes` (`createIfAbsent`, or `replaceIfVersion` for an overwrite), and remove with `remove` guarded by the version read before the copy. Every one of those calls already fires `fs/before-mutate` and `fs/observed`, so the journal records a moved file as one creation and one removal and undo restores both without new journal code or checkpoint classification. A move of a directory copies the tree first and removes the source bottom-up; a failed copy removes what it wrote, and a failed removal reports that both trees exist.

Symbolic links and special files are refused. `listDir` reports a link to a file as a file, so the walk probes each entry with `lstat` itself; a test that put a link inside a tree showed the copy would otherwise have flattened it.

### `multi_file_edit` applies several entries per file

The duplicate-path rejection is gone. Entries apply in order and each sees the previous result, the failing entry is named in the error, and `changedFiles` counts files. A preview records the version seen before the first entry for each file.

### `run_tests` reports failures, not output

The tool lives in `tool-extras`, which already owns the captured-subprocess helper. It detects the framework, runs its machine-readable mode, and parses it into counts and failing tests. Unreadable output is returned as a bounded tail, never as a pass.

## Alternatives considered

**An abstract `rename` on the filesystem service.** Rejected: every backend would have to implement an operation that `readBytes`, `writeBytes`, and `remove` already express, and a provider-level rename would bypass the capture boundary unless each provider called it by hand.

**Recursive removal in `removeDir`.** Rejected: one call could delete a tree the journal cannot restore. The tool removes files individually, so each one is captured.

**A `git` tool and an automatic project summary.** Deferred; neither was needed to make moves undoable or test output short.

## Known limits

Directory creation and removal are not undone, since they carry no content. Snapshots under `snapshots/` list every tool schema and the system prompt, so they need a refresh on a POSIX host; this change did not refresh them. `cargo test` is not parsed by `run_tests`.

## Consequences

The model now has tools for the path operations it used to do in a shell, and those operations enter the change journal. A moved or copied file is captured like any other write, so the Keep/Undo dock and checkpoint restore cover it. The tool list grows by five (`move_file`, `copy_file`, `make_dir`, `file_info`, `run_tests`), which adds schema tokens to every request and shifts the prompt cache prefix once; their guidance is one system-prompt section that is hidden whenever `move_file` is not visible to the scope.

`multi_file_edit` no longer rejects a repeated path, so a caller that relied on that error now gets sequential edits instead. `FsErrorCode` gains `FS_UNSUPPORTED`, `FS_EXISTS`, and `FS_NOT_EMPTY`, which consumers that switch on the closed union must handle.

Follow-ups: refresh the recorded-session snapshots on a POSIX host, and add a `cargo test` parser to `run_tests` if Rust projects need it.
