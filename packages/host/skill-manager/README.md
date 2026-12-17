---
description: "Remote service that lists, creates, removes, and describes the skills of one installation, so the model chooses a skill by its written description, for the Skills settings tab and for maintainers."
kind: "package-reference"
---

# @eddym06/traceagent-host-skill-manager

English | [中文](README.zh.md)

## Summary

The `skillManager` Remote lets the web client manage the skills of the installation it runs in. A skill is a `SKILL.md` bundle in the installation's own skills folder, the folder the filesystem provider already watches; this package lists skills, creates them, removes them, and writes their description, and the next model step sees the change. Each installation resolves its own folder from its own home, so an npm-installed `ta` and a repository checkout never share skills. The model reads only each description to choose a skill.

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

Mount `@eddym06/traceagent-host-skill-manager` in a profile that serves the web client; the `web-app` bundle already does. Clients call four Remote methods under the `skillManager` namespace:

| Method | Effect |
|---|---|
| `listSkills` | Returns the managed folder and every skill: the ones in that folder (editable) first, then the ones other sources contribute (read-only). Each row's `catalogTokens` estimates what the skill's line in the model's skill catalog costs (characters divided by four), and is 0 for a skill only the user can start. |
| `createSkill` | Validates the name and writes `<name>/SKILL.md` with frontmatter and the instructions. With no description the default model writes one from the instructions. |
| `removeSkill` | Deletes one managed skill's folder. |
| `describeSkill` | Stores the given description on a managed skill, or has the default model write one from its instructions. |

A failed call returns `ok: false` with an `error` string instead of throwing, so a caller can show the reason inline.

### Which folder it manages

By default the service manages `skills` under the installation's home (`$TA_HOME`, or `~/.ta`). Set the `skillsRoot` config to use another folder. Only directory bundles with a valid `SKILL.md` are listed as managed, and names must be kebab-case, which also keeps every path inside the folder.

### Descriptions

A description is one or two sentences telling the model when to load the skill. Editing one rewrites only the `description:` key of the frontmatter, folded block scalars included; every other key and the instructions are kept byte for byte.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The skills folder is the only state: every call re-reads it, so an edit made by hand or by the model is visible on the next list. Managed skills are read from disk so a new skill shows at once, while other sources come from the skill registry, which has the watcher's delay. Writes take a file lock and replace the file atomically; the lock file lives beside the target, so the skill's folder is created first.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `SkillManagerGateway`: the `skillManager` Remote and the description pass |
| [`src/skill-file.ts`](src/skill-file.ts) | Pure frontmatter reader, renderer, and description editor |
| [`src/types.ts`](src/types.ts) | Public payload types |
| — | No runtime invariant companion is published; the folder is the only state. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Skill registry](../../skill/skill/README.md) — the catalog this service also reads.
- [Filesystem skill provider](../../skill/skill-filesystem/README.md) — watches the folder this service writes.
- [Model-facing skill tool](../../skill/tool-skill/README.md) — the catalog of names and descriptions the model reads.
- [Skills settings tab](../../client/ui-settings-skills/README.md) — the browser surface that calls this service.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a Remote-only service that registers nothing model-facing; the model-visible catalog stays in `ta-tool-skill`. A generated description is one auxiliary model request (the skill's instructions, capped at 7000 characters, and a 240-token output cap) that is separate from any session.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Directory bundles only** — flat `<name>.md` skills and skills in other roots are listed read-only and cannot be edited here.
- **Description and create/remove only** — a skill's instructions cannot be edited in place; edit the file, or delete and create the skill again.
- **Registry lag for other sources** — skills the registry contributes appear after the provider's watcher refreshes.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
