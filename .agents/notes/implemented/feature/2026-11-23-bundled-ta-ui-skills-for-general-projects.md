# Agent Note: Bundled `-ta` skills guide the agent in the user's own projects

Status: implemented

## Problem

TraceAgent ships bundled skills in `packages/skill/skill-filesystem/bundled-skills/`. The `-ta` suffix marks skills that guide the agent directly in the user's real projects; they are separate from the repository-only `dsh-*` skills. The first drafts covered only UI and motion. They treated every project as a new React 19 + Tailwind v4 build, mixed TraceAgent's own UI (a Send/Stop button, a context gauge, a composer) into generic examples, stated stack preferences as absolute bans, pointed at skill names that no longer existed, repeated the same recipes, and loaded about 21 KB before any playbook. The agent also had no guidance for everyday engineering work (debugging, tests, security, APIs and data, Git and delivery, starting a project) and no shared rule for when to act, ask, or only analyze.

## Decision

Ten skills describe an autonomous agent working in someone else's project. Each `SKILL.md` stays between 4 and 10 KB, keeps its description under the 500-character catalog limit in `tool-skill`, and routes to `references/` and `assets/` that the agent reads on demand.

| Skill | Scope |
|---|---|
| `working-agreement-ta` | Base contract: execute direct requests, ask little, analyze without editing on "recommend / review", scope and end-of-task suggestions, task planning, operational safety, honest reports, and an index of the other skills |
| `reasoning-ta` | Domain-independent problem solving: the understand, decompose, compare, decide, verify loop, a catalog of techniques, human and model failure modes, and playbooks with templates (decision memo, root-cause analysis, pre-mortem, assumptions log) |
| `code-reviewer-ta` | Reviewing and auditing code: review process, severity and confidence rubric, evidence-based finding format, checklists by category, per-language pitfalls, repository audit, review of AI-generated code, and a fix mode that applies only confirmed findings on request |
| `ui-ux-agent-ta` | Interface craft: project-first rules, design direction, quality bars, frameworks, materiality, verification, a self-critique loop with a scored rubric, reference case studies, and starter assets (`tokens.css`, `type-scale.css`, `components.css`, `tailwind-theme.css`, `audit-snippet.js`, rendered example pages and screenshots) |
| `ui-motion-design-ta` | Motion, scroll, 3D, and interactivity (games, canvas, drag, sound): a tool ladder from CSS to Three.js, recipes, `assets/motion.css`, and the `assets/game-loop.js` starter. Games live here, not in a separate skill, so any interactive request loads the same guidance |
| `project-bootstrap-ta` | New projects: stack selection by goal, tooling baseline, and templates (`.gitignore`, `.editorconfig`, `.env.example`, CI for Node and Python, Dependabot, Dockerfile, README, `tsconfig`, `pyproject`) |
| `debug-test-ta` | Debugging method, test strategy and tools by language, and performance profiling, in one skill because the work is continuous (reproduce, regression test, measure) |
| `security-ta` | OWASP Top 10:2025 mapping, secure coding by vulnerability class, authentication and secrets, supply chain and CI hardening, AI-generated code review, and LLM and agent application risks |
| `backend-data-ta` | API design, SQL modeling, indexes, transactions, zero-downtime migrations, SQLite and PostgreSQL practice, and service reliability |
| `delivery-ta` | Git and pull request flow, documentation (including `AGENTS.md`), dependency and framework upgrades, and CI/CD and deployment |

Shared design rules:

- **Project first.** Skills read the manifests, tokens, and conventions and follow the project's stack. Tables say what to do when a capability exists and what to do when it does not; absent capabilities become suggestions.
- **Defaults, not bans.** Anti-pattern lists are defaults the project can override. Library choice follows a ladder and dependencies must pay for their weight.
- **Evidence for visual quality.** `assets/examples/` holds two HTML pages built from the starter assets and PNG captures of them (light, dark, mobile, and an "avoid / prefer" comparison). `audit-snippet.js` was run against those pages and against an external landing page to confirm that it reports real contrast, target-size, and text-size problems.
- **Time-sensitive facts.** Versions, standards, and tool settings (Node LTS line, TypeScript 7 native compiler compatibility, pnpm release-age settings, OWASP Top 10:2025, NIST SP 800-63B-4) were checked against web sources in November 2026; each skill tells the agent to confirm them against the installed version.
- **Catalog wording.** `tool-skill` keeps domain-neutral text: the `skill` tool description and the catalog reminders tell the model to load a skill when the task falls in a domain its description covers and to read the linked references that the task needs. They name no domains.

## Alternatives considered

**Keep the absolute prohibitions and rely on the agent to override them.** Rejected: an autonomous agent follows the strongest instruction, so a ban on `forwardRef` or `tailwind.config.js` would trigger rewrites of working projects.

**Require the agent to propose three to five visual options before building.** Rejected: the owner wants the agent to act on direct requests with few questions, and an interactive comparison blocks small tasks and headless runs.

**One skill per topic (debugging, testing, performance, API, database, Git, docs, CI/CD…).** Rejected: about fifteen catalog entries cost tokens in every session and make skill selection less reliable. Topics that form one workflow share a skill with separate references.

**Copy the owner's own projects into the skill as examples.** Rejected for code: the bundled skills ship with the product. `references/case-studies.md` distills their decisions and the audit findings instead.

**Name domains (UI/UX, motion, docs, testing) in the `skill` tool description.** Rejected: it hardcodes product bias into a global tool prompt.

## Consequences

The agent applies the same standards to unfamiliar stacks, changes less of an existing project, and surfaces extra ideas as suggestions instead of edits. The catalog grows from two to ten lines (about 4.5 KB of descriptions per session). The skills are Spanish prose with English technical terms. The bundled size is about 0.8 MB, mostly the example screenshots. The skills have not been exercised in recorded agent sessions; the first real tasks should compare results with and without them. Skill content is model-visible only when the `skill` tool loads it, so no recorded-session snapshot changes; `tool-skill`'s catalog wording and its unit test changed together.
