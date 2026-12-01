# Agent Note: Keep repository scans aligned with package names

Status: implemented

## Problem

Several source scanners still recognized the former `@deepseek-ai` and `dsh-*` package names after the repository had moved to `@eddym06/traceagent-*`. This made catalog partition and TypeScript path coverage checks report false gaps. Related generated catalogs also lacked ownership links for newly surfaced API types, and several capability roles were absent from the generated documentation graphs.

## Decision

Update scanner predicates to recognize the current package specifiers. Keep the small set of test-only source subpath aliases as explicit handwritten entries outside the generated alias region. Add catalog links where an owning documentation page exists, and use named source-file exemptions only for types without a catalog page. Complete the role classifications used to generate documentation graphs.

## Alternatives considered

- Broadly exempting uncovered specifiers would conceal missing catalog entries and stale scan rules.
- Editing generated catalogs by hand would leave them out of sync with their generators.
- Removing test-only aliases would break existing source-level test resolution.

## Consequences

Catalog and path checks now cover the renamed package graph. Generated documentation remains reproducible from source metadata, while explicitly owned exceptions and handwritten test aliases remain visible at their respective boundaries.
