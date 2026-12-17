---
description: "The model-facing data_peek tool for users and maintainers choosing, configuring, or debugging how the agent learns the structure of a large JSON, JSON Lines, YAML, CSV, or SQLite file without reading it into the context."
kind: "package-reference"
---

# @eddym06/traceagent-tool-data-peek

## Summary

`ta-tool-data-peek` gives the agent a `data_peek` tool that describes a data file instead of reading it. For JSON and YAML it returns the keys with their types, how often each key appears, and array lengths; for JSON Lines the same, merged over every line; for CSV and TSV the delimiter, the header, each column's types, and the row count; for SQLite the tables with their columns and row counts. A few sample rows follow. JSON Lines and delimited text are streamed and SQLite is read page by page, so a large file is never held whole.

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

Load this plugin when the agent works with data files. It registers the `data_peek` tool and a guidance section, and needs the `ctx.tools`, `ctx.systemPrompt`, and `ctx.fs` services. A session's branch view (`workspace-branch-view`) is used as the root when the session has one.

### When to choose it

Choose it for agents that write code against fixtures, exports, API dumps, logs in JSON Lines, spreadsheets saved as CSV, or local SQLite databases, where reading the file with `read` would fill the context with rows and still not show the whole structure.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-data-peek'
```

| Field | Default | Meaning |
|---|---|---|
| `sampleRows` | `3` | Sample rows shown unless the call asks for another number |
| `maxRows` | `20` | Most sample rows a call may ask for |
| `maxLines` | `120` | Most lines of structure shown; the rest are counted |
| `maxDepth` | `8` | Levels of nesting followed in JSON and YAML |
| `maxKeys` | `40` | Most distinct keys listed for one object; an object with more is shown as a map of values |
| `exampleChars` | `60` | Most characters of an example value or a table cell |
| `sampleChars` | `400` | Most characters of one sample row |
| `maxParseBytes` | `64,000,000` | Largest JSON or YAML file parsed whole |
| `maxColumns` | `60` | Most columns described for a CSV file or a table |
| `maxTables` | `30` | Most tables described for a database |
| `maxPageReads` | `20,000` | Most database pages read in one call |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-data-peek) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

The format comes from the file's first bytes (the SQLite header, or a leading `{` or `[`) and then its extension: `.json`, `.geojson`, `.jsonl`, `.ndjson`, `.yaml`, `.yml`, `.csv`, `.tsv`, `.sqlite`, `.db`. A `.json` file that holds one value per line is read as JSON Lines. `at` follows a key path such as `items[0].meta` (negative indexes count from the end) in JSON and YAML, and names a table in SQLite, which then shows its `CREATE` statement, its indexes, and its first rows. A key seen in only some objects is marked with `?` and the share of objects that have it. A CSV column with six or fewer distinct values lists them. A SQLite count that would read more than `maxPageReads` pages says "at least", and a database with pending changes in its `-wal` file says they are not included.

### What can go wrong

A missing file, a folder, or a file in another format fails the call and says why. Invalid JSON names the line where parsing stopped; invalid YAML gives the parser's message. A key path that does not exist lists the keys that do. A JSON or YAML file larger than `maxParseBytes` is refused. A database whose pages point past the end of the file is reported as truncated or damaged.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **Structure, not content.** Every value is merged into one shape per place in the data, so a million records cost the same few lines as ten.
- **Never whole when it can be parts.** JSON Lines and delimited text are read as a stream through `ctx.fs`; SQLite is read page by page through `readByteRange`, by a reader that follows the file format directly, so it works on every file system backend without a SQLite library.
- **Bounded by configuration.** Lines, depth, keys, columns, tables, rows, characters, parse size, and page reads are `Config` fields.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, format detection, key paths, and the description of each format |
| [`src/shape.ts`](src/shape.ts) | Merging parsed values into one shape and rendering it as a tree |
| [`src/csv.ts`](src/csv.ts) | Streaming delimited-text parser, delimiter sniffing, and column statistics |
| [`src/sqlite.ts`](src/sqlite.ts) | SQLite file format: header, b-tree pages, overflow pages, records, and `CREATE TABLE` columns |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-scout](../tool-scout/README.md) — a map of the workspace, which names the data files worth a peek.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-data-peek) — the exact `data_peek` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why data files get their own tool.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_DATA_PEEK` order.

##### data_peek guidance

```markdown
## data_peek
Before you read a data file that may be large (JSON, JSON Lines, YAML, CSV or TSV, or a SQLite database), call data_peek on it instead of read: it returns the structure (keys and types, how often each key appears, array lengths, column types, tables and row counts) and a few sample rows. Pass at to look inside one part: a key path such as items[0].meta for JSON or YAML, or a table name for SQLite.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`data_peek` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-data-peek): `path`, `at`, and `rows`.

#### Token effect

Fixed schema cost while `data_peek` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

A title line with the format and size, then the structure, then the sample rows. A CSV export reads like this.

##### data_peek result

```markdown
users.csv: CSV, 132 B
5 rows, 4 columns, comma-separated, with a header row.
Columns:
- id: integer; 1 to 5; e.g. "1"
- name: text; e.g. "Ana"
- plan: text; values: "pro", "free"
- signed_up: date; 1 empty; e.g. "2026-01-04"

First 2 rows:
| id | name | plan | signed_up |
| 1 | Ana | pro | 2026-01-04 |
| 2 | Lee, Jr. | free | 2026-02-11 |
```

#### Token effect

Data-dependent and bounded by `maxLines`, `maxColumns`, `maxTables`, `sampleRows`, and `sampleChars`.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **JSON and YAML are parsed whole.** A file above `maxParseBytes` is refused; a streaming JSON reader is left for later.
- **A key path cannot name a key that holds a dot or a bracket.**
- **SQLite virtual generated columns shift the sample values.** They are declared in `CREATE TABLE` but not stored, so the values after one are shown under the wrong names.
- **Parquet, Excel, and Avro are not read.**

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool reads files on each call and keeps no state or event stream of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
