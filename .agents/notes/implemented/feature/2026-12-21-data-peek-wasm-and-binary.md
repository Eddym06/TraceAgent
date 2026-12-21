# Agent Note: `data_peek` describes WebAssembly modules and other binary files

Status: implemented

## Problem

`PLAN.md` (Fase 4) left WebAssembly and generic binary files without a reader: `read_image` covers images and `read_document` covers PDF and office documents, but a `.wasm` file, an executable, an archive, or an unknown blob gave the agent nothing between "not a format data_peek reads" and reading raw bytes. The plan named the missing piece as a per-format analyser with a bounded result.

## Decision

- `data_peek` gains two formats, chosen from the first bytes before the extension: `wasm` for the `\0asm` header, and `binary` for a file in no other format whose first 512 bytes hold a NUL byte, more than one control character in ten, or a known signature. Plain text in no data format is still refused.
- `packages/fs/tool-data-peek/src/wasm.ts` reads section headers one byte range at a time, then reads whole only the described sections (type, import, function, table, memory, export, start), each only when it is within `maxParseBytes`; a larger one is listed as not read. It reports imports and exports with function signatures, defined memories and tables, the start function, and entry counts per section. A GC-proposal composite type ends signature reading, and a component-model binary gets its section list only. More than `maxPageReads` sections, or a section that runs past the file, is reported as truncated or damaged.
- `packages/fs/tool-data-peek/src/binary.ts` names the format from a signature table, reads ELF, PE, and Mach-O header fields, measures entropy and collects printable strings over the first `stringScanBytes`, and dumps `hexBytes` bytes. `at` takes a byte offset in decimal or `0x` hex.
- `at` in WebAssembly takes `imports`, `exports`, or `sections`; the overview bounds each list by `maxKeys`, and a full list by `maxLines`.
- New `Config` fields: `hexBytes`, `stringScanBytes`, `maxStrings`, `minStringLength`. `maxParseBytes` and `maxPageReads` also bound WebAssembly sections.
- The tool description and the system prompt section name the two new formats, so the recorded-session sidecars that carry them change by that text only.

## Alternatives considered

**A separate `read_binary` tool.** Rejected: the agent already reaches for `data_peek` on files it cannot read as text, the tool already owns byte-range reading and bounded output, and a second tool would add schema cost to every request.

**Use `wabt`, `wasm-tools`, or `binaryen` to disassemble WebAssembly.** Rejected: each adds a native or large dependency on a tool call path for facts that a few hundred lines of format reading give, and the existing SQLite reader set that precedent.

**Disassemble code sections.** Rejected for now: function bodies are large and rarely what the agent needs to decide its next step; imports, exports, and signatures answer how a module is wired.

## Consequences

The agent can tell what a WebAssembly module expects from its host and what it offers, and can identify and inspect an unknown binary without reading it into context. Text files that are not data are still refused with the same message. Unit coverage: `packages/fs/tool-data-peek/tests/binary.spec.ts`, which builds modules byte by byte and checks one with `WebAssembly.validate`.
