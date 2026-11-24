# Agent Note: Offer follow-up cards by default after creation work

Status: implemented

## Problem

`propose_next_actions` told the model to call it only when a "genuinely useful optional next step remains" and to skip it when the answer was complete. The persona bullet added "completely finished" and "only if helpful". After a creation task (a generated app, page, or feature) the model read both as permission to skip, so users almost never saw a follow-up card even when a concrete improvement was obvious.

## Decision

The tool description and the persona bullet now name the trigger: a finished turn that created, built, or changed something. In that case the model offers one to three concrete next steps by default, recommended first (a specific weak spot it noticed, missing tests, a release step). Plain answers, explanations, trivial edits, and turns with nothing useful left still skip the card.

The guard rails stay: the card is the last call of a completed turn, at most one per turn, and never a substitute for `ask_user_question`. The guidance sits in the existing persona bullet, which is already conditional on the tool being present, so no new system-prompt section or order key was added.

A later real run wrote its suggestions as a text line instead of a card. The bundled `working-agreement-ta`, `ui-ux-agent-ta` and `backend-data-ta` report templates asked for a `Sugerencias (opcional, máx. 5)` line, and the model followed the template. Those skills now send suggestions to `propose_next_actions` when the tool exists, and keep the text line only for sessions without it.

The same run exposed two client faults. The card hid itself whenever any later node existed, but a Turn always ends with a closing text step after the tool result, so a successful offer vanished once that text arrived. `NextActionsCard` now ignores a later assistant step with no tool call, and a later offer replaces an earlier one. The `propose_next_actions` call also counted as a tool call in the process pill (`1 tool call` for a Turn that only offered); it is excluded from `toolCallCount` and from process membership, because the card is its own node.

Letting the closing text stay after the card put the card above that text, because the offer is anchored at its tool call. `ChatNodeList` now orders each Turn's offers last, before the Turn's tail (`placeOffersLast`), so the card is the final item of the Turn.

## Alternatives considered

No alternatives were recorded when this was decided. The note shows one choice: the card is offered by default after creation work through prompt and template wording, with no code that forces or enforces an offer (see Consequences). A new system-prompt section was avoided by reusing the existing conditional persona bullet.

## Consequences

- The persona text and the tool schema description changed, so the generated tool catalog and any recorded session that includes them need regeneration.
- Nothing enforces one offer per turn or that an offer is useful; that stays a prompt-level request.
- `goal` tools are unchanged: they remain for long-running objectives, not single-turn work.
