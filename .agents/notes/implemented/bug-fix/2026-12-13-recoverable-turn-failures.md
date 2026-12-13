# Agent Note: Recoverable failures that ended or cluttered turns

Status: implemented

## Problem

Recorded sessions showed three failures that cost the user a turn or a retry:

- One active package that could not be resolved failed the DeepSeek plugin package inventory, and with it the whole model request, five times.
- `propose_next_actions` rejected 39% of its calls, mostly for a label a few characters over the limit, an unused field, or a `prompt` on a decline choice.
- A provider that answers with a JSON error body, for example a 404 for a model that is gone, showed that body verbatim in the chat.

## Decision

- The inventory leaves out an entry it cannot identify, warns once per entry, and sends the request.
- The next-actions reader cuts a long label to fit and ignores fields a choice does not use. Question, detail, prompt and action-count limits still reject.
- The chat reads the status and the provider's sentence from a JSON error body and has its own copy for 404. The recorded failure and its code are unchanged, so sessions already on disk read the same way.

## Alternatives considered

- **Tolerating every failing request extension in the adapter.** Rejected: extensions that carry provider state rely on preparation failing closed.
- **Raising the label limit.** Rejected: the limit fits the card's button, and models exceed any limit now and then.
- **A new failure code for 404 in the pi-ai adapter.** Rejected: it would leave recorded sessions showing the raw body.

## Consequences

- The package inventory can be incomplete; the warning names the omitted entry.
- An error body whose code is not an HTTP status and that has no message is still shown as recorded.
