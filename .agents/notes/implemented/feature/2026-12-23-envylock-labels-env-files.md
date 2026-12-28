# Agent Note: an agent reads and corrects a .env file without seeing its keys

Status: implemented

## Problem

[EnvyLock](2026-12-23-envylock-values-an-agent-uses-and-never-sees.md) hid what the user typed into its form. A project that already had a `.env` file showed every key at the first `read`. The user also makes mistakes in such a file, a space, a missing letter, two keys swapped, and the agent has to find and correct them. Refusing the file would leave that work to the user.

## Decision

The file on disk keeps its real values, because programs read them. What an agent sees and writes is another spelling of the same file: each secret is a label, `[EnvyLock:NAME]`, and everything else is as it stands. Writing the labelled text puts each value back.

- **One view for every text tool.** `ctx.fs.setTextView()` changes what `readText`, `streamText`, `writeText`, and `editText` show and accept. `read`, `edit`, `write`, `patch`, and the other file tools need no code of their own. Byte operations stay exact, so undo, copies, and moves carry the real file.
- **The values join the redactor.** A shell, a search, a diff, or a program that prints a key goes through the masking the vault already had. The files are found before a session's first call, again at intervals, and at once when a call or its result names one.
- **What is secret is decided by exclusion.** Numbers, switches, readable text, and addresses without a login are shown. Whatever is not recognized is hidden. Of a database address only the password is hidden.
- **Short or ordinary passwords** are hidden beside their variable. Hiding `postgres` everywhere would garble ordinary output.
- **Diagnosis tells the kind of fault, never a piece of the value.** For a length it tells the difference. It checks starts and lengths only for services that publish them.
- **Characters inside a hidden value** cannot be reached by an edit of the labels, so `[EnvyLock:NAME|repaired]` stands for the value without them. The agent decides where to write it, and the change shows in the same diff as every other.
- **A real test asks the service.** `envylock_test` sends one read-only request per known service, after the user agrees, and returns a verdict instead of the answer, which describes the user's account.

A value of the vault, or of another project, enters a file only after the user agrees, and never one that Git would commit.

## Alternatives considered

**Show the first and last characters of a key.** This was the product owner's first idea. Rejected with their agreement: for a short password it gives most of the value away, and it does not say what is wrong. Known public starts such as `sk-` are named in the diagnosis.

**Encrypt the text and let the agent see the cipher.** Rejected: a changed cipher cannot be written back, and the agent learns nothing from it that a name does not tell.

**Special tools to read and edit `.env` files.** Rejected: every other tool would still show the file, and the model would have to know when to use which.

**Replace the file by a labelled one, and fill in values at start.** Rejected: programs that the user starts outside TraceAgent would read labels.

**The `dotenv` package.** It returns names and values without their places, and an edit must keep comments, quotes, order, and line endings. The parser here keeps the offsets.

## Consequences

- Every tool call checks the known files with `stat`, and looks at the workspace folder itself. The folders below it are searched too, unless the last search took long: the next one then waits fifty times that duration. A new file further down can stay unknown during that pause when a program reads it and neither the call nor its result names it.
- What a file shows can change at the same version, because a label depends on the names in the vault. The caches of `read` skip such a file.
- An agent that reads files without `ctx.fs`, such as a Codex or Claude Code session, sees the real file.

## Known gaps

- Files in a container or on another machine are masked by the form of their lines, and only when a call names them.
- Checkpoints hold the real file on this computer.
- A command that disguises a value it reads from the file is not recognized, as before.
