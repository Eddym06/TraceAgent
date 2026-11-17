# Agent Note: Shipped personas and default language servers

Status: implemented

## Problem

Four shipped presets each carried a copy of the same persona prose, and the copies had already drifted: every composition header named a preset that no longer existed, the package README listed three presets that were never shipped, and the Creator persona pointed at the retired `~/.dsh` home. A fix to one behavior needed four edits and a reviewer to notice the three that were missed.

The duplicated text also asserted things the runtime did not provide. The Agent and Plan personas told the model to use `lsp` and `impact`, but no shipped composition mounted an `lsp` provider: `tool-lsp` waited for a service that only test fixtures supplied, so the tool stayed out of every real catalog while the persona described it. Ask mode said it was read-only when the preset only seeds the access selector, and the model can widen it afterwards. The trust section both said the workspace's `AGENTS.md` overrides "these defaults" and ranked it below the user's request, which is two answers for the same pair.

## Decision

**`agent-presets/persona` owns the shipped personas.** `src/persona.ts` exports one row with a `mode` and an optional trailing sentence; it holds the shared body once and only the opener, mode rules, and read-only tool list differ. A preset names its mode instead of embedding prose. The row renders its tool choices against the assembling scope (`ctx.tools.get(name, scope)`), the rule the filesystem and search sections already follow, so a mode never names a tool its catalog lacks.

**One authority ladder.** The prompt states three tiers: this prompt and the runtime context (safety, permissions, and what counts as an instruction), the user's current request, then the workspace's `AGENTS.md`/`CLAUDE.md`, which overrides this prompt's defaults for style, conventions, and workflow but never the first tier. The contradictory sentence is gone.

**Ask mode describes the access the session has.** The persona says the runtime context reports the granted access and that a needed change should be handed to another mode. The access selector remains the enforcement point.

**TraceAgent ships a working local language server stack.** `@eddym06/traceagent-lsp-defaults` mounts `lsp-stdio` providers: the TypeScript server packaged as its own dependency, resolved from its installed manifest and launched with `process.execPath`, plus `pyright-langserver` and `clangd` when those commands resolve on `PATH`. Each candidate is one independent child plugin, so a missing executable or an extension another provider already handles removes that server and leaves the rest. The base bundle mounts the seam and this row, which makes the persona's `lsp` guidance true out of the box.

**A deployment that owns language servers disables both base rows.** `lsp-seam` and `lsp-defaults` are the composition's default stack; `snapshots/session/lsp-definition` disables them because its own fixture server and tool are the subject of that scenario.

## Verification

- `packages/preset/agent-presets/tests/persona.spec.ts` pins the three-tier ladder in every mode, the Ask sentence, conditional tool naming, the current harness home, and scoped registration with disposal.
- `packages/lsp/lsp-defaults/tests/defaults.spec.ts` pins packaged-server resolution (including a missing install and a missing CLI), optional-server selection, a routed query reaching the provider, and omission when another provider owns `.ts`.
- `pnpm run typecheck`, `verify-cordis-config`, and `verify-workspace` pass with the new package, base rows, and TypeScript path alias.
- `pnpm run test:snapshot -- -t lsp-definition` boots the patched scenario; its request comparison differs only by the documented Windows `pwsh` substitution.

## Alternatives considered

**Keep the four YAML copies and add a parity gate.** A gate catches divergence after the fact and still requires four edits; the persona's tool names would still be static text.

**Remove the `lsp`/`impact` sentences.** Rejected by the product direction: local code navigation should work without configuration, so the sentences became true instead of disappearing.

**Detect language servers only on `PATH`.** A machine without a globally installed server would still get a dead tool, which is the defect this change removes. Packaging one TypeScript server makes the common case unconditional; the optional servers stay detection-based.

**Fail the whole provider row when one configured server is unavailable.** `lsp-stdio` still fails loud for explicit deployment configuration. The default catalog instead mounts one child per candidate, because one absent optional binary is not a deployment error.

## Consequences

Every base-derived profile (Web, headless, ACP, SDK) resolves the packaged server at boot and registers any PATH-detected servers. Nothing spawns until a query reaches a handled extension. A deployment that mounts its own `lsp-stdio` providers with overlapping extensions must disable `lsp-defaults`; otherwise the conflicting default server is logged and omitted, and the deployment provider keeps the route.

Ask mode no longer promises immutability; the model reads the live access policy from the runtime context, and the permission service remains the only enforcement point. The persona package README, the preset README, the lsp group map, and the LSP subsystem page describe the new ownership and the packaged server.

`apps/cli/tests/web-agent-presets.e2e.ts` covers the four shipped modes through the real Web composition, with a test-local minimal fixture for the small-catalog scenarios. It runs on both platforms: the shell expectation follows `process.platform`, the `0o600` copy-mode assertion is POSIX-only, and the global layer is pinned to the MCP broker's three tools. It also pins a limitation this change exposed: a switch rebinds the preset scope, so tools a row registered directly on the Agent (memory and schedule) persist until the session ends. One `lsp-stdio` push-diagnostics spec is timing-sensitive under parallel load and passes alone.
