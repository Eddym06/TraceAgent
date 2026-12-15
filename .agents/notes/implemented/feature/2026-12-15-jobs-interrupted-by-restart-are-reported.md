# Agent Note: a restart tells the session which background jobs it ended

Status: implemented

## Problem

Closing or updating the application stops its backend, and the jobs registry kills every running job. After reopening the session the model had only the earlier message saying a command moved to the background; it never learned that the command ended, so it waited for or read a job that no longer existed.

## Decision

`LocalJobRegistry` keeps one small file per running job under `journalDir` (`$TA_HOME/jobs/<session>/<pid>-<job>.json`) and deletes it when the job ends while the process runs. Teardown rewrites the file with the stop time and the end of the job's output (`journalTailChars`, 4000) before it cancels the job. `JobRegistry.interrupted(owner)` returns and forgets the records of a session: those marked by an orderly stop, and those whose process no longer exists, which covers a crash. `tool-jobs` calls it when the session's agent is created and injects one notice with the commands, how long they ran, and their last output. It does not wake the model, because the person who reopened the session decides when it acts. Records unclaimed after `journalRetentionDays` (14) are deleted when the registry starts.

## Alternatives considered

Keeping the processes alive across a restart was rejected: the backend is a child of the application, the installer replaces the files it runs from, and output would still be lost. Restarting the commands automatically was rejected because a command may not be safe to repeat; the model decides with the exact command in front of it. Writing the interruption into the session log at teardown was rejected: the log may already be closed at that point, while the journal survives a crash too.

## Consequences

Job ids restart at 1 in every process, so the notice says the old ids are invalid. A job interrupted by closing one session while the application keeps running is reported the next time that session opens, which is accurate: the registry cancelled it.
