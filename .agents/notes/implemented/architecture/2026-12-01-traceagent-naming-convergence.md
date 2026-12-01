# Agent Note: TraceAgent naming convergence

Status: implemented

## Problem

The repository used `dsh` and `DeepSeek Harness` names for TraceAgent packages, runtime configuration, plugin identifiers, persisted metadata, and user-facing surfaces. Those names obscured the current product identity and made APIs inconsistent.

## Decision

Active source, package names, paths, English and Spanish user-facing text, CSS tokens, skills, environment variables, and current documentation use TraceAgent names. The local package `@eddym06/traceagent-subagent-dsh-sdk` is now `@eddym06/traceagent-subagent-sdk`; this changes only the package name in this repository.

| Legacy name | Current name | Compatibility behavior |
|---|---|---|
| `DSH_HOME` | `TA_HOME` | `TA_HOME` wins when both are set; `DSH_HOME` remains a fallback. |
| Other `DSH_*` environment names | Corresponding `TA_*` names | The resolver copies a legacy value only when the corresponding new name is unset. |
| `dsh-resource://` | `ta-resource://` | Writers emit `ta-resource://`; readers accept both schemes. |
| `manifest.dsh` | `manifest.ta` | Writers emit `ta`; readers normalize `ta` or legacy `dsh`. |
| `dsh_*` DeepSeek extension registrations | `ta_*` | Registrations using a legacy prefix are published under the new prefix. Both type keys remain readable. |
| `dsh-*` Cordis plugin IDs | `ta-*` | Legacy IDs in inserted entries and patch selectors normalize to current IDs. |
| `@dshScopeScan` | `@taScopeScan` | Source annotations and their generator gates use the current tag. |
| `--dsh-*` and `dsh-*` CSS names | `--ta-*` and `ta-*` | Current styles and references use the new names. |

Session format and SQLite schema versions remain unchanged. No session-log structure or migration was introduced. DeepSeek remains the LLM provider name; its provider environment variables and API URLs are unchanged.

The root README and its translations, Chinese and i18n files, archived Agent Notes, vendored code and notices, generated `lib/` and `dist/`, and committed historical session data remain frozen. Historical documentation fragment IDs remain as aliases so existing links keep resolving. References to the separate legacy `~/.dsh` npm program remain to warn users away from its port. The badge raster still contains its old text; its source path is renamed, but updating the image is pending because the image editor returned 403 and the CLI alternative was declined.

## Alternatives considered

**Remove every legacy spelling immediately.** Rejected because existing user configuration, persisted manifests, resource URIs, plugin IDs, and registrations must remain readable.

**Change session or SQLite versions to rewrite the names.** Rejected because names are normalized at existing read and write boundaries without changing data structure, so a format migration is unnecessary.

**Rename the npm package outside the repository.** Rejected because it is already published and the requested scope is a local repository rename.

## Consequences

New configurations and outputs use TraceAgent names while supported old values continue to resolve. Compatibility aliases remain until maintainers can establish that old user files and integrations are no longer in use. Retire an alias only with an explicit compatibility decision, evidence of non-use, and a clear failure for unsupported legacy plugin references; never silently reinterpret persisted user data.
