import { describe, expect, it } from 'vitest'
import type { ToolResultNode } from '@eddym06/traceagent-client-ui-chat/client'
import { fileDeltaModel } from '../src/client/tool/models/file-delta-model.ts'

function completed(meta?: unknown, isError = false): ToolResultNode {
  return {
    kind: 'tool-result', seq: 2, time: 2, callId: 'write-1',
    call: { name: 'multi_file_edit', argsRaw: '{}' }, callTime: 1,
    content: [], isError, subCalls: [], ...(meta === undefined ? {} : { meta }),
  }
}

describe('fileDeltaModel', () => {
  it('returns persisted per-file line counts', () => {
    expect(fileDeltaModel(completed({ fileDeltas: [
      { path: 'src/a.ts', linesAdded: 2, linesRemoved: 1 },
      { path: 'src/new.ts', linesAdded: 3, linesRemoved: 0 },
      { path: 'src/empty.ts', linesAdded: 0, linesRemoved: 0 },
    ] }))).toEqual([
      { path: 'src/a.ts', linesAdded: 2, linesRemoved: 1 },
      { path: 'src/new.ts', linesAdded: 3, linesRemoved: 0 },
    ])
  })

  it('omits running, failed, absent, and malformed metadata', () => {
    const running = { callId: 'c', name: 'write', argsRaw: '{}', turn: 1, step: 1, time: 1, subCalls: [] }
    expect(fileDeltaModel(running)).toEqual([])
    expect(fileDeltaModel(completed({ fileDeltas: [{ path: 'a', linesAdded: 1, linesRemoved: 0 }] }, true))).toEqual([])
    expect(fileDeltaModel(completed())).toEqual([])
    expect(fileDeltaModel(completed({ fileDeltas: 'bad' }))).toEqual([])
    expect(fileDeltaModel(completed({ fileDeltas: [null, [], {}, { path: 1, linesAdded: 1, linesRemoved: 1 }, { path: 'b', linesAdded: Number.NaN, linesRemoved: 0 }, { path: 'c', linesAdded: 1, linesRemoved: Number.NaN }, { path: 'd', linesAdded: -1, linesRemoved: 0 }] }))).toEqual([])
  })
})
