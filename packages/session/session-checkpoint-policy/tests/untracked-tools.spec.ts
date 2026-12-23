/**
 * Tool coverage classification: every tool this repository registers has to be
 * classified, and a deployment can override any of them loudly or not at all.
 */

import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  CODE_EXEC_NOT_TRACKED,
  DEFAULT_TOOL_TRACKING,
  MCP_NOT_TRACKED,
  SHELL_NOT_TRACKED,
  SUBAGENT_NOT_TRACKED,
  TOOL_NOT_TRACKED,
  resolveToolTracking,
  toolTracking,
  untrackedToolReason,
} from '../src/untracked-tools.ts'

const catalog = fileURLToPath(new URL('../../../../docs/tool-catalog.md', import.meta.url))

describe('tool tracking defaults', () => {
  it('classifies the seam, read-only, shell, MCP, and unknown names', () => {
    expect(toolTracking('write')).toBe('fs-tracked')
    expect(toolTracking('read')).toBe('read-only')
    expect(toolTracking('replace_lines')).toBe('fs-tracked')
    expect(toolTracking('delete')).toBe('fs-tracked')
    expect(toolTracking('move_file')).toBe('fs-tracked')
    expect(toolTracking('copy_file')).toBe('fs-tracked')
    expect(toolTracking('make_dir')).toBe('fs-tracked')
    expect(toolTracking('file_info')).toBe('read-only')
    expect(toolTracking('browser_cdp')).toBe('read-only')
    expect(toolTracking('browser_console')).toBe('read-only')
    expect(toolTracking('browser_network')).toBe('read-only')
    expect(toolTracking('browser_perf')).toBe('read-only')
    expect(toolTracking('propose_next_actions')).toBe('read-only')
    expect(toolTracking('show_widget')).toBe('read-only')
    expect(toolTracking('bash')).toBe(SHELL_NOT_TRACKED)
    expect(toolTracking('mcp__github__create_issue')).toBe(MCP_NOT_TRACKED)
    expect(toolTracking('not_a_registered_tool')).toBe(TOOL_NOT_TRACKED)
  })

  it('reports a reason only for tools that can write outside the journal', () => {
    expect(untrackedToolReason('write')).toBeUndefined()
    expect(untrackedToolReason('read')).toBeUndefined()
    expect(untrackedToolReason('env_doctor')).toBe(SHELL_NOT_TRACKED)
    expect(untrackedToolReason('envyclock_run')).toBe(SHELL_NOT_TRACKED)
    expect(untrackedToolReason('preview_change')).toBe(SHELL_NOT_TRACKED)
    expect(untrackedToolReason('snapshot_review')).toBeUndefined()
    expect(untrackedToolReason('test_impact')).toBe(SHELL_NOT_TRACKED)
    expect(untrackedToolReason('migrate_check')).toBeUndefined()
    expect(untrackedToolReason('codemod')).toBeUndefined()
    expect(untrackedToolReason('perf_profile')).toBe(SHELL_NOT_TRACKED)
    expect(untrackedToolReason('probe')).toBe(CODE_EXEC_NOT_TRACKED)
    expect(untrackedToolReason('ci_doctor')).toBeUndefined()
    expect(untrackedToolReason('bisect')).toBe(SHELL_NOT_TRACKED)
    expect(untrackedToolReason('data_peek')).toBeUndefined()
    expect(untrackedToolReason('trace_resolve')).toBeUndefined()
    expect(untrackedToolReason('api_lookup')).toBeUndefined()
    expect(untrackedToolReason('scout')).toBeUndefined()
    expect(untrackedToolReason('pwsh')).toBe(SHELL_NOT_TRACKED)
    expect(untrackedToolReason('run_chain')).toBe(SHELL_NOT_TRACKED)
    expect(untrackedToolReason('run_code')).toBe(CODE_EXEC_NOT_TRACKED)
    expect(untrackedToolReason('run_tests')).toBe(CODE_EXEC_NOT_TRACKED)
    expect(untrackedToolReason('subagent')).toBe(SUBAGENT_NOT_TRACKED)
    expect(untrackedToolReason('anything_else')).toBe(TOOL_NOT_TRACKED)
  })

  it('lets a deployment override one name and the MCP prefix', () => {
    const overrides = resolveToolTracking(
      { write_probe: 'fs-tracked', run_code: 'read-only', mcp__fs__write: 'fs-tracked' },
      'test.untracked',
    )

    expect(untrackedToolReason('write_probe', overrides)).toBeUndefined()
    expect(untrackedToolReason('run_code', overrides)).toBeUndefined()
    expect(untrackedToolReason('mcp__fs__write', overrides)).toBeUndefined()
    // The prefix still applies to servers the override did not name.
    expect(untrackedToolReason('mcp__other__write', overrides)).toBe(MCP_NOT_TRACKED)
  })

  it('rejects an unknown classification at load', () => {
    expect(() => resolveToolTracking({ write: 'probably-fine' }, 'test.untracked'))
      .toThrow(/test\.untracked\.write must be one of/)
    expect(resolveToolTracking(undefined, 'test.untracked')).toBeUndefined()
  })
})

describe('catalog completeness', () => {
  it('classifies every tool the repository registers', async () => {
    const text = await readFile(catalog, 'utf8')
    const names = [...text.matchAll(/^### `([^`]+)`$/gmu)].map(match => match[1] as string)
    expect(names.length).toBeGreaterThan(50)

    const unclassified = [...new Set(names)].filter(name => DEFAULT_TOOL_TRACKING[name] === undefined)
    expect(unclassified).toEqual([])
  })
})
