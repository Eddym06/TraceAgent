# Agent Note: terminal output is folded, saved, and then summarized

Status: implemented

## Problem

A program that prints one line many times costs the model every copy. The summary of oversized tool output never ran: `spill-policy` read the optional `llm` service through `ctx.llm` without injecting it, Cordis threw, and the failure was logged and replaced by the head and tail preview. The code behind that failure also claimed a saved full output it did not write, did not tell the summarizer what the call was for, ignored `summarizeAboveBytes` below `maxInlineBytes`, and received only the tail that the shell executor had already cut at 64,000 bytes.

## Decision

`spill-policy` folds runs of identical lines in terminal tool results into one line ending in `(Nx)`, runs of lines that count up by one into one line reading `(first..last)`, and lines redrawn with carriage returns into their last frame, and registers one system-prompt paragraph that explains the marks. Terminal results above `summarizeAboveBytes` are saved, then summarized by the session's model with the call arguments and reasoning disabled; the result carries the summary, the saved locator, and the last lines verbatim. The result also carries the lines that report a failure, picked by a fixed word list and numbered against the saved file, because a summary with a small output budget drops some of many errors. A result that cannot be saved is neither summarized nor cut. The base composition raises the shell executors' output cap to 400,000 bytes so the whole output reaches this policy.

`collapseSimilarLines` folds lines that differ only in their numbers into the first line plus the range of each varying number; it is deliberately lossy and refuses failure lines. `collapsePathPrefixes` replaces the directories a path list shares with `…/` on the lines between its first and last path, which stay whole as anchors. The summary asks for a number of words that grows with the square root of the output size, capped by `summaryMaxWords`, and its header names the file holding the full text.

## Alternatives considered

Folding lines that differ in more than one number, or in timestamps or hashes, was rejected because the fold could no longer restore the original lines. A counting fold is limited to one number that rises by exactly one, keeps zero padding, and skips lines that hold a failure word, so tests can write the output out again and compare it with the original.

Summarizing every tool's result above `summarizeAboveBytes` was rejected: search and fetch results are read for their exact text, so they are summarized only above the inline cap.

Folding inside the shell executors was rejected because the policy already sees every terminal tool, including background job reads.

## Consequences

A summary costs one more model request. A line that merely contains a failure word, such as `0 errores`, is kept too. A program that itself prints a line ending in `(Nx)` cannot be told apart from a folded one. Sub-calls made by `run_code` receive up to 400,000 bytes of shell output as a program value.
