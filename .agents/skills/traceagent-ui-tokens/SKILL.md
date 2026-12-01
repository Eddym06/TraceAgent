---
name: traceagent-ui-tokens
description: Use before authoring or reviewing client UI styles in TraceAgent packages; enforces reading docs/design/TOKENS.md and tokens/hilo.tokens.json and verifying token, contrast, and CSS lint gates.
---

# TraceAgent UI Tokens ("Hilo")

Read [docs/design/TOKENS.md](../../../docs/design/TOKENS.md) and inspect [tokens/hilo.tokens.json](../../../tokens/hilo.tokens.json) before writing or editing CSS, CSS Modules, or inline token styles under `packages/client/` or `apps/web/`.

## Authoring Rules

1. **Consume semantic or component tokens, never raw hex or reference ramps.** Use semantic `--ta-*` or component `--ta-{modal,menu,toast,switch,input,toolbar}-*` variables from `packages/client/ui-theme/src/styles/traceagent-tokens.css` and `traceagent-brand.css`; never add new `--dsw-*` usages or use `--ta-ref-*` directly in components.
2. **Use the fixed type and radius scales.** Pick `--ta-text-{2xs,xs,sm,md,body,lg,xl}` (`11/12/13/14/15/17/22px`) and `--ta-radius-{1,2,3,4}` / component radius tokens; avoid arbitrary pixel literals.
3. **Preserve high contrast and reduced motion.** Every interactive border uses `--ta-line-control`, focus outlines use `--ta-focus` and `--ta-ring-width`, animations avoid animating `left`, `filter: blur()`, or `box-shadow`, and keyframe animations include local `@media (prefers-reduced-motion: reduce)` guards.
4. **Update token docs when editing token CSS.** Whenever `traceagent-tokens.css` or `traceagent-brand.css` token values change, regenerate both outputs so automated checks stay green.

## Verification

Run these commands after token or client stylesheet changes:

```sh
node docs/design/scripts/gen-tokens-doc.mjs --check
node docs/design/scripts/export-dtcg.mjs --check
node docs/design/scripts/contrast.mjs current
pnpm run lint:css
```
