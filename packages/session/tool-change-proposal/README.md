---
description: "The model-facing `preview_change` tool: propose visual edits that the user compares in their own app before they are made, for users and maintainers choosing or configuring it."
kind: "package-reference"
---

# @eddym06/traceagent-tool-change-proposal

## Summary

`preview_change` lets an agent show a visual change instead of making it. The agent gives the edits, the command that starts the app, and the page that shows the change. The user sees the page Before and After and presses Apply or Discard. The tool never writes the project; [change-proposals](../change-proposals/README.md) does, once the user applies.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The `agent`, `manual`, and `creator` presets include it. It needs `ctx.tools`, `ctx.systemPrompt`, and `ctx.changeProposals`; where no surface mounts the proposals service, the tool stays absent.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-change-proposal'
```

It takes no settings.

### When it is used

The guidance tells the agent to ask once per conversation whether the user wants to see a visual change first, since that takes some more tokens, and to keep to the answer. Changes with nothing to see are made as usual.

### When the user is asked

Copying the project's `.env` files makes the app work on real data, so `env_files` raises an approval question graded high risk, which no preset or autonomy level answers. A session without approval questions refuses it. The command that starts the app follows the same confirm rules as a shell command.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`execute` turns the arguments into a `ProposalRequest` and waits until the comparison is ready. The result names the proposal, how much of each screen changes, the title and first words of the changed page, and the errors that only the changed version reports, so the agent notices a wrong page or a broken one without seeing a picture. A proposal that could not be shown is a result too, not a tool error, and its text says why.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The tool, its approval question, and the guidance section |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [change-proposals](../change-proposals/README.md) — copies, servers, pictures, and the decision.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-change-proposal) — the exact argument schema.
- [ui-change-proposal](../../client/ui-change-proposal/README.md) — the comparison the user sees.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

One guidance section at the shell tool's order.

##### Proposal guidance

```markdown
## Showing a visual change before making it
preview_change shows the user their own app Before and After an edit, and leaves the project as it is until they press Apply.
- Use it when the user asks for a change they will see on a page of this project (colors, layout, texts, a component, a new section) and you can start the app. Read the files first, then give all the edits of the change in one call instead of editing the files.
- The first time this comes up in a conversation, and unless the user already said what they prefer, ask with ask_user_question in their language: "I can show it to you first. It uses some more tokens of your key." with the options "See the proposal" and "Do it directly". Keep to that answer for the rest of the conversation.
- Do not use it for changes with nothing to see, such as logic, tests, or documentation, nor when the app cannot be started: edit the files as usual.
- When the user asks to adjust a proposal, call it again with based_on and only the new edits, written against the proposed text.
- While a proposal is open, do not make its edits with other tools. A message tells you what the user decided.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`preview_change` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-change-proposal).

#### Token effect

Fixed schema cost while the tool is available.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

The proposal's id, the share of each screen that changes, the page's title and first words, and new errors; or why there is nothing to compare, with the last lines the app printed.

#### Token effect

A few sentences; the app's output is limited to its last 25 lines.

#### KV Cache effect

Appended to the history; earlier messages do not change.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The agent does not see the pictures.** It learns how much changed and what the page says, not whether it looks good.
- **One proposal at a time.** A call while another proposal is being prepared is refused.
- **Subagents cannot propose.** Only the lead agent talks to the user, so a subagent describes its change in its result.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool holds no state; the proposals service owns the lifecycle.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
