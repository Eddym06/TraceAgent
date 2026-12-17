---
description: "The model-facing env_doctor tool for users and maintainers choosing, configuring, or debugging the check of a machine's development setup: tool versions and copies on PATH, PATH entries, shells, PowerShell's execution policy, line endings, and long paths, with a focus on Windows."
kind: "package-reference"
---

# @eddym06/traceagent-tool-env-doctor

## Summary

`ta-tool-env-doctor` gives the agent an `env_doctor` tool for failures that point at the machine rather than the code. One read-only script, run through the session's `pwsh` or `bash` tool, reports each common tool's version and every copy of it on PATH, the shells, PATH entries that are missing, repeated, or quoted, PowerShell's execution policy, git's line ending settings with the files whose endings are off, and whether Windows and git allow long paths. It changes nothing.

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

Load this plugin when the agent works on developers' own machines, Windows ones above all. It registers the `env_doctor` tool and a guidance section, and needs the `ctx.tools` and `ctx.systemPrompt` services and a `pwsh` or `bash` tool at call time. The script runs as a child call of that tool, so the sandbox, approvals, and hooks apply to it as to any command, and permission presets ask about it once.

### When to choose it

Choose it for coding agents that set up or run projects on the user's computer, where "command not found", the wrong Node, a blocked `npm.ps1`, or a path too long cost several turns of guessing. A container built from a known image rarely needs it.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-env-doctor'
```

| Field | Default | Meaning |
|---|---|---|
| `shell` | `auto` | The shell tool the check runs in; `auto` takes `pwsh` when it is registered, otherwise `bash` |
| `tools` | `node`, `npm`, `pnpm`, `git`, `python`, `java`, `dotnet`, `go`, `cargo`, `docker`, … | The programs looked for, with the first line of their version |
| `timeoutMs` | `60,000` | Time limit for the check |
| `eolFiles` | `10` | Most files listed for each line ending problem |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-env-doctor) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

Each tool is looked up the way the shell finds it (`Get-Command -All -CommandType Application` in PowerShell, `type -ap` in bash); the first copy is the one that runs, and its version is the first line of `--version` (`version` for `go`, `-version` for `java`). The Microsoft Store `python` alias is never run. Line endings come from `git ls-files --eol`: files committed with CRLF (unless their attributes ask for CRLF), files with mixed endings, and files checked out with CRLF where `.gitattributes` asks for LF. The long path check adds the repository folder to its longest tracked path and compares it with Windows' 260 character limit, `LongPathsEnabled`, and git's `core.longpaths`.

### What can go wrong

A shell that prints none of the script's lines fails the call with the end of what it printed. Outside a git repository the line ending and path length checks are skipped and the result says so. A fix that needs the user's settings, such as the execution policy, PATH, or the registry, is named for the user, never made.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **Read-only.** The script prints facts; the user's PATH, policy, registry, and git settings are theirs to change.
- **One call, one approval.** Every probe runs in one script through the shell tool, so stepwise approval asks once.
- **Facts the agent can act on.** A problem names the file, the path, or the setting, and the plain fix.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, choosing the shell, and running the script |
| [`src/script.ts`](src/script.ts) | The PowerShell and bash scripts and the lines they print |
| [`src/report.ts`](src/report.ts) | Reading those lines and turning them into problems and the report |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-pwsh](../tool-pwsh/README.md) and [tool-bash](../tool-bash/README.md) — the shell tools the check runs through.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-env-doctor) — the exact `env_doctor` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why the check only reads.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_ENV_DOCTOR` order.

##### env_doctor guidance

```markdown
## env_doctor
When a command fails in a way that points at the machine rather than the code (a tool not found or the wrong version, a script PowerShell will not run, a path too long, line ending noise in a diff), or before you set up a project on Windows, call env_doctor once. It lists the version and place of each common tool and any other copies later on PATH, the shells, PATH entries that are missing, repeated, or quoted, PowerShell's execution policy, git's line ending settings and the files whose line endings are off, and whether Windows and git allow long paths. Pass `tools` for programs it does not look for by default. It changes nothing: a fix that needs the user's settings is theirs to make, so tell them what it found.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`env_doctor` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-env-doctor): `tools` and `shell`.

#### Token effect

Fixed schema cost while `env_doctor` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

A header with the system, the shell, and the folder, then the problems, the tools found with their versions and other copies, the shells, PATH, git's settings, and, on Windows, the long path settings. A check on a Windows machine with an old Node later on PATH reads like this.

##### env_doctor result

```markdown
env_doctor: Windows (Microsoft Windows NT 10.0.22631.0), checked through pwsh 7.4.6 in C:\Users\dev\src\shop; 3 problems.

Problems:
- PowerShell's execution policy is Restricted, so script shims such as npm.ps1 and pnpm.ps1 do not run in PowerShell: call npm.cmd or pnpm.cmd, or ask the user to run Set-ExecutionPolicy -Scope CurrentUser RemoteSigned.
- python is the Microsoft Store alias (C:\Users\dev\AppData\Local\Microsoft\WindowsApps\python.exe), not an installed Python: install Python, or turn the alias off in Windows Settings under App execution aliases.
- 1 file checked out with CRLF though .gitattributes asks for LF (checked out before the rule, or saved by an editor that writes CRLF): scripts/release.sh.

Tools:
- node 22.11.0: C:\Program Files\nodejs\node.exe; 1 other copy later on PATH: C:\Users\dev\AppData\Roaming\nvm\v18.20.4\node.exe
- npm 10.9.0: C:\Program Files\nodejs\npm.cmd
- git 2.47.0: C:\Program Files\Git\cmd\git.exe
- python: C:\Users\dev\AppData\Local\Microsoft\WindowsApps\python.exe
Not found: pnpm.

Shells: pwsh (C:\Program Files\PowerShell\7\pwsh.exe), powershell (C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe), cmd (C:\Windows\System32\cmd.exe); not found: bash, wsl.

PATH: 5 entries, 161 characters; 1 missing (C:\Python311\Scripts).

Git (C:/Users/dev/src/shop): core.autocrlf=true, core.eol=(unset), core.longpaths=(unset), core.symlinks=false, core.filemode=false; .gitattributes present.

Long paths: Windows off (LongPathsEnabled 0), git core.longpaths off.
Longest tracked path: 122 characters (packages/web/src/components/checkout/payment-methods/__snapshots__/saved-card-selector.test.tsx.snap).
```

#### Token effect

Data-dependent and bounded by the configured tools and `eolFiles`.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Only the tools it looks for.** A program outside `tools` is checked only when the call names it.
- **First line of the version.** A program whose `--version` prints a banner first shows that line.
- **No fixes.** Changing PATH, the execution policy, or long path settings is left to the user.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool runs one script per call and keeps no state or event stream of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
