---
description: "Skills tab in Web Plugins settings for the traceagent web client: lists this installation's skills, and creates, removes, and describes them without editing files."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-settings-skills

English | [中文](README.zh.md)

## Summary

The **Skills** tab in Settings → Plugins manages the skills of the installation the page is served from. It lists this installation's own skills with an editable description, creates new ones from a name, a description, and instructions, and deletes them; skills other sources contribute appear below, read-only. The model reads only each skill's description to choose one, so this tab is where that routing text is written or generated. The tab reads and writes through the `skillManager` Remote.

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

Open Settings, choose **Plugins**, and select the **Skills** tab. The tab reads no Remote during plugin activation: opening it mounts the component, which lists the skills once and again after every change.

### The `/skill` command

The composer's **+** menu lists a **Skills** row in its Commands section, and typing `/skill` runs the same command. It submits nothing: it opens Settings directly on this tab.

### Reading a card

Each card names a skill, marks it as belonging to this installation, and shows an editable description. A skill the model is not allowed to invoke carries an extra tag. Below the cards, the folder the skills live in is shown.

### Creating a skill

**New skill** opens a form. The name accepts lowercase letters, digits, and single hyphens, and also becomes the `/name` command. The instructions are the full content loaded only once the model chooses the skill. The description is optional: left empty, the model writes one from the instructions. A refused request shows its reason inside the form and keeps what was typed.

### Descriptions and removal

The description box is what the model reads to choose between skills. **Save description** stores the edited text; **Write with model** replaces it with one the model writes from the skill's instructions. **Delete** asks for a second press before it removes the skill's folder.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The plugin registers one entry in the `settings.plugins.tab` slot with id `skills` and injects four plain callbacks — list, create, remove, describe — that each call the `skillManager` Remote and turn a failed result into a thrown error. The component owns only view state; the list is always re-read from the Host after a change.

### Source map

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Plugin entry: dictionaries, slot registration, the `/skill` command, and the four Remote callbacks |
| [`src/client/SkillsSettingsTab.tsx`](src/client/SkillsSettingsTab.tsx) | The tab: skill cards, create form, states |
| [`src/client/locales.ts`](src/client/locales.ts) | English and Chinese dictionaries |
| [`src/index.ts`](src/index.ts) | Inert Host loader entry |
| — | No runtime invariant companion is published; the tab holds no state beyond the Host's answer. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Skill manager service](../../host/skill-manager/README.md) — the Remote this tab calls and the folder it edits.
- [Model-facing skill tool](../../skill/tool-skill/README.md) — the catalog of names and descriptions the model reads.
- [MCP settings tab](../ui-settings-mcp/README.md) — the sibling tab in the same Plugins section.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a browser-side settings surface that registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Description and create/delete only** — a skill's instructions cannot be edited here; edit its `SKILL.md`, or delete and create it again.
- **This installation's skills folder only** — skills from other sources are listed read-only.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
