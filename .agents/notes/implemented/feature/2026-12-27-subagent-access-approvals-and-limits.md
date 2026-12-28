# Agent Note: The lead agent sets a subagent's access and limits, and its questions reach the user

Status: implemented

## Problem

A delegated child rejected every operation that needed approval, so under Manual mode it could only read. The lead agent could not give one child less access than itself, nor widen it later, and a child had no limit of its own. The [earlier decision](2026-08-10-subagent-approval-pinned-never.md) pinned approvals to `never` because no screen showed a child's question. Moving browser work and code review into subagents makes these children do work that needs approval.

## Decision

- `childApprovals` on the subagent service is `reject` by default and `user` in the Web app bundle, whose composer shows the question. With `user`, a child copies its parent's access preset, autonomy level, and approval policy. Agent mode on Full access therefore asks nothing, and Manual mode asks the user even on Full access.
- When a parent that acts without asking starts a child with less access, the child's asks are rejected. That parent already decides about its child, so it widens the access itself instead of sending the user a question.
- The delegation tool takes `access`, and `agent_access` changes it together with a message. The change travels with a message because a finished child is not in memory; the message resumes it. The subagent service refuses access wider than the caller's own, so no tool or other caller can bypass the rule.
- The user's confirm-before rules, such as asking before `git push`, also bind children. A child that cannot ask is refused and told to leave the command to the lead agent.
- Children have a step limit in the shipped presets. The lead's settlement notice names the limit that stopped a child, and a child near its limit is told to report. That notice enters with the next step instead of waiting in the inbox, because a pending message would keep a finished child from settling.
- The limit guard reads the session log the first time it meets a session. A child's limits are written before the child is published, and a resumed session's limits are only in its log, so a live listener alone misses both.
- An open conversation shows its own question first, then one from any subagent below it. The Host sends the command with a subagent's request, because the open conversation does not contain that tool call. Commands are sent whole, since the user decides on them. The sidebar marks the conversation above a waiting subagent.

## Alternatives considered

- **Always asking the user for a child.** Rejected: on Full access in Agent mode the user chose not to be asked, and the lead agent would ask for something it may do itself.
- **Letting the lead agent answer a child's approval request.** Rejected: the lead may be idle or waiting on that child, and a model's answer must not count as the user's approval in Manual mode.
- **Changing access without a message.** Rejected: it would need a second way to resume a stored child, and the child would not know that it can retry.
- **A time limit for children.** Left out of the presets: time spent waiting for the user's approval counts, so an unanswered question would stop the child.
- **`childApprovals: user` as the default.** Rejected: headless and SDK compositions have nobody watching a child, which is the problem the earlier decision solved.

## Consequences

A child in the Web app can wait for the user for as long as the lead agent can; `agent_status` shows that it is waiting. Compositions that keep the default behave as before, and their recorded model text is unchanged. Children of external providers keep their own permission systems and reject `access` and `limits` at mount.
