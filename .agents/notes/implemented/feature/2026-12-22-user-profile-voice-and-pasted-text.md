# Agent Note: A profile of the person, one voice, and pasted text

Status: implemented

## Problem

The agent spoke to everyone as to a developer, forgot how each person wanted to be treated, and could not tell text the person typed from a prompt or log they pasted from somewhere else.

## Decision

`ta-agent-memory` keeps a profile in its global storage: a fixed list of dimensions (name, language, role, technical level, goals, communication, work style, likes, dislikes, context). It renders them as a system prompt section once per session, so the model-visible text is in the logged request header and stays stable for the prefix cache. After each turn with typed input, one small request on the session's own route (`purpose: 'user-profile'`, logged as `memory/profile-llm-request`) returns the dimensions that changed. The person reads, corrects, deletes or switches the profile off in Settings. Health, religion, politics, sexual orientation, ethnicity, finances and secrets are never recorded.

Every shipped mode starts from the same voice text: plain words, no assumed technical background, examples, one recommendation.

A long paste into the composer is sent inside `<pasted_content>` tags when it reaches the message unchanged. The transcript folds it, the profile request drops it, and the persona treats its instructions as material.

## Consequences

Each turn with typed input costs one extra small model request on the person's key. The profile text goes to the model provider with every conversation. A person who edits a pasted block turns it back into their own words.

## Alternatives considered

**Let the model call a tool to record the profile.** Rejected: in live runs it did not call it on the first message. The `profile_update` tool remains for explicit corrections.

**Guess pasted text from its wording.** Rejected: the clipboard event is direct evidence.

## Known gaps

- The learner has no switch of its own in Settings apart from turning the profile off.
- Recorded-session snapshots have no scenario for the profile.
