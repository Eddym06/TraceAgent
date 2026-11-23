# Agent Note: Bundled `-ta` UI skills target the user's own projects

Status: implemented

## Problem

TraceAgent ships two bundled skills, `ui-ux-agent-ta` and `ui-motion-design-ta`, in `packages/skill/skill-filesystem/bundled-skills/`. The `-ta` suffix marks skills that guide the agent directly in the user's real projects; they are separate from the repository-only `dsh-*` skills. The first drafts treated every project as a new React 19 + Tailwind v4 build, mixed TraceAgent's own UI (a Send/Stop button, a context gauge, a composer) into generic examples, and stated stack-specific preferences as absolute bans, so the agent would rewrite working code or contradict a project's brand. Two skills also pointed at names that no longer existed (`ui-motion-design`, `ui-ux-agent`), repeated the same recipes, and loaded about 21 KB before any playbook.

## Decision

Both skills now describe an autonomous agent working in someone else's project.

- **Operating contract.** An imperative request is executed without asking about design or library choices; questions are reserved for blockers that change the product. A request for a recommendation, analysis, or review switches to analysis mode with no edits. Optional improvements are reported as at most five one-line suggestions with effort; bugs and accessibility defects inside the code being touched are fixed.
- **Project first.** The skill reads `package.json`, tokens, and components, then follows the project's framework, component library, and design language. A table says what to do when a capability (dark mode, tokens, i18n, reduced motion, tests) exists and what to do when it does not.
- **Decision rules instead of bans.** Anti-slop items are defaults the project can override. Library choice follows a ladder (project's own, CSS, WAAPI, Motion, GSAP, Anime.js, Three.js, Rive/Lottie). Added dependencies must pay for their weight and are reported.
- **Structure.** Each `SKILL.md` stays near 8 KB and routes to `references/` loaded on demand. `ui-ux-agent-ta` gains `design-direction`, `quality-bars`, `verification`, `other-frameworks`, and `materiality-and-dataviz`; the old `advanced-motion-architecture` is removed, and its motion content lives only in `ui-motion-design-ta` (`ui-recipes`, `scroll-and-timelines`, `three-webgl`). Descriptions stay under the 500-character catalog limit in `tool-skill`.
- **Corrections to the earlier recipes.** Version-conditional React 19, React Compiler, Next 15, and Tailwind v4 guidance; accessible tabs with roving tabindex; Suspense placed both outside (lazy chunk) and inside (assets) the R3F canvas; `frameloop` handling; Lenis disabled under reduced motion; `@supports` guards for `corner-shape`, `animation-timeline`, and `backdrop-filter`; GSAP license caveat; no global `animation-duration: 0.01ms` reset.
- **Catalog wording.** `tool-skill` keeps domain-neutral text: the `skill` tool description and the catalog reminders tell the model to load a skill when the task falls in a domain its description covers and to read the linked references under `resourceBase` that the task needs. They name no domains, so the host does not bias the model toward the bundled skills.

## Alternatives considered

**Keep the absolute prohibitions and rely on the agent to override them.** Rejected: an autonomous agent follows the strongest instruction, so a ban on `forwardRef` or `tailwind.config.js` would trigger rewrites of working projects.

**Require the agent to propose three to five visual options before building.** Rejected: the owner wants the agent to act on direct requests with few questions, and an interactive comparison blocks small tasks and headless runs.

**Merge both skills into one.** Rejected: the motion skill carries library matrices and recipes that most UI tasks do not need; separate descriptions let the catalog load only the relevant one.

**Name domains (UI/UX, motion, docs, testing) in the `skill` tool description.** Rejected: it hardcodes product bias into a global tool prompt and names domains with no bundled skill.

## Consequences

The agent applies the same craft standards to unfamiliar stacks but changes less of an existing project, and it surfaces extra ideas as suggestions instead of edits. Library and browser-support claims are time-sensitive and were not checked against external sources; they are phrased as "confirm against the installed version". The skill text is Spanish prose with English technical terms, matching the previous drafts. Skill content is model-visible only when the `skill` tool loads it, so no recorded-session snapshot changes; `tool-skill`'s catalog wording and its unit test changed together.
