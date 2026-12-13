---
description: "The model-facing propose_next_actions tool: one optional next step offered at the end of a turn, accepted or dismissed without pausing the loop."
kind: "package-reference"
---

# @eddym06/traceagent-tool-next-actions

## Summary

`propose_next_actions` lets the model close a turn with one optional follow-up instead of asking for it in prose. It records a question, an optional detail line, and one to three choices, then returns at once: nothing waits, and the turn ends with ordinary assistant output. Choosing an action sends that action's `prompt` as a normal user message in a later turn; a decline choice sends nothing. The package records the offer but does not render it, so a client must present the recorded call.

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

Compose this plugin wherever the model should be able to offer a next step: it registers one tool on `ctx.tools` and needs no other service.

### When the model calls it

The tool is for a finished turn that created, built, or changed something and left a concrete follow-up the user can start with one click: a specific improvement, missing tests, or a release step. The tool description and the persona bullet both tell the model to offer it by default after that kind of work and to skip it for plain answers, explanations, trivial edits, and when nothing useful remains. A task the model is still working through has nothing to choose. Put the recommended action first and write each prompt as the instruction the model would want to receive:

```json
{
  "question": "¿Creo un sketch de prueba de tono para el DAC como entorno aparte?",
  "detail": "Va en firmware/experiments/dac_tone/ y no toca firmware/src/.",
  "actions": [
    { "label": "Sí, crearlo", "prompt": "Sí, crea el sketch de prueba de tono para el DAC en firmware/experiments/dac_tone/." },
    { "label": "No por ahora", "decline": true }
  ]
}
```

### Bounds and failure

An offer has one to three actions, a question of at most 240 characters, a detail of at most 500, and prompts of at most 1000; breaking one of these rejects the call with a model-visible error. Two slips are repaired instead, because rejecting them only cost the model a retry: a label longer than 48 characters is cut to fit with `…`, and fields a choice does not use, including a `prompt` on a `decline` action, are ignored.

### What the model gets back

`{"shown":true}`. The tool never waits for the human, so its result carries no answer; a chosen action reaches the model later as an ordinary user message.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Tool registration, argument validation, and the immediate result |
| — | No runtime invariant companion is published: a recorded offer commits nothing beyond its own `tool/call` and `tool/result` pair, which the Session log already owns. |

### Validation

`readNextActions` is the single reader of the model's arguments: the tool's `execute` and the client's projection both call it, so an offer a client can render is exactly an offer the tool accepted. Arguments arrive from the model, a process boundary, so it validates instead of trusting the declared types.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-ask-user](../tool-ask-user/README.md) — the blocking sibling: a question the turn waits on.
- [User interaction subsystem reference](../../../docs/subsystems/user-questions.md) — the answered seam this tool deliberately avoids.
- [ui-next-actions](../../client/ui-next-actions/README.md) — the Web card that presents the recorded offer.

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The generated [`propose_next_actions` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-next-actions): the question, detail, and per-choice label, prompt, and decline fields.

#### Token effect

Fixed schema cost on every request where the tool is visible.

#### KV Cache effect

Prefix-stable while the definition and visibility are unchanged.

### Tool-call history and result

#### What the model sees

Its own call arguments, and the result `{"shown":true}`. A pick arrives as a later user message carrying the chosen action's prompt; a dismissal leaves no trace.

#### Token effect

Arguments are data-dependent retained tokens; the result is one short block.

#### KV Cache effect

Append-only; nothing after the request prefix is invalidated.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Nothing enforces one offer per turn** — the prompt asks for it and the tool accepts several calls; two calls render two cards.
- **The offer reaches no model that re-reads the turn** — a call is not an answer, so a resumed session sees the recorded offer only as its own tool history.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
