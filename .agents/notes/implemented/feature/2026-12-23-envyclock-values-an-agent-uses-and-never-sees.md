# Agent Note: EnvyClock, values an agent uses and never sees

Status: implemented

## Problem

A task that needs an API key or a password had two ways to get it. The user pasted it in the chat, which sends it to the model provider and stores it in the session log, or created a `.env` file by hand, which the agent can read. Either way the model sees the secret, and the next session does not know that it exists. `ctx.credentials` keeps the harness's own provider keys and has no way for an agent to ask for or use one.

## Decision

A vault, `ctx.envyclock`, with four parts:

- **Ask.** `envyclock_request` describes one or more values, and a card above the composer holds the form. The call returns at once and the agent goes on working; the answer goes from the form to the vault, and a notice with the names wakes the agent.
- **Store.** `$TA_HOME/.envyclock` holds each value under AES-256-GCM. The master key is sealed by Windows data protection for the signed-in user, and is an owner-only file elsewhere. The name, visibility, hosts, and command consent are authenticated with the value.
- **Use.** `envyclock_run` lends values to one nested shell call as environment variables. `envyclock_http` has the harness send the request, only to hosts the user approved.
- **Hide.** The vault masks known values in every tool result, and `ctx.sessions.filterText()` masks them in whatever else enters the log. The log is the only source of model history, so a masked log means a masked history. The tab that shows a background job's live output applies the same filter to everything the job printed, not to each chunk.

The host keeps one memory note per notebook with names and purposes, so later sessions know what exists.

### What holds and what does not

Holds, with a test for each: the form's answer, printed values in the listed encodings, background output and notices, a value pasted after it was stored, an edited vault file, a redirect, and a host the user did not approve.

Does not hold: a command that disguises or sends a value it was given, another program running as the same user, a file a command wrote, and a value that was in the chat before it was stored. The asking step exists because of the first one. The form, the approval question, and the package README say this instead of promising secrecy.

### Consent

A command asks each time, because it can do anything with a value. The user can turn that off per value in the form. Hosts are approved in the form. These questions are graded high risk, so no preset or autonomy level answers them, and a session without approval questions refuses the use.

### A form does not stop the agent

The first version blocked the tool call and replaced the composer until the user answered. A user who has to look up a key could then neither write nor see the agent get on with the rest. Now the form stays open beside both. A message the user sends closes it: they chose to say something instead of answering, and a form left behind would ask about a situation that has changed. Typed values are dropped, and the agent is told in the same step as the message, so it can ask again.

What saving newly allows, a site or every project, is always on the card, because the user agrees to it with the button. The rest is behind Details.

An automatic goal round is held back while a form is open; it would only find the values missing and spend the round allowance.

## Alternatives considered

**Keep the form open when the user sends a message.** Rejected by the product owner: the message interrupts the action the form belongs to.

**Let an agent's forms stack.** Rejected: two cards crowd the space above the composer, so the second waits for the first.

**Store values in `ctx.credentials`.** Rejected: that file is plain text and is read by provider code; mixing user values into it would let a tool name a provider key.

**Write a `.env` file.** Rejected for now: the agent can read a file in the workspace, so the value would be one `read` away. Programs get the same variables from `envyclock_run`.

**Mask only tool results.** Rejected: job notices, hooks, and user messages reach the log without passing through a tool result. A test without the log filter shows the leak.

**Placeholders in any tool argument.** Rejected: replacing `<<NAME>>` inside `bash` or `write` would put the value in a process list or a file, and every tool would need its own escaping rules.

**A general web request tool.** Not built: `envyclock_http` refuses a request that uses no stored value.

## Consequences

- Every string that enters a session log passes a synchronous filter. With an empty vault the filter returns at once.
- A stored value that is an ordinary word is masked wherever it appears.
- Values under six characters are refused.
- The tools ship only in the presets of surfaces with a form, so headless and SDK prompts are unchanged.

## Known gaps

- No system key store on macOS and Linux.
- The background tasks tab can show up to five characters of a value, or seven of an encoded one, while the rest is still being printed.
