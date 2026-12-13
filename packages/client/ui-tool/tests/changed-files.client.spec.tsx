// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolResultNode } from '@eddym06/traceagent-client-ui-chat/client'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { es } from '@eddym06/traceagent-client-ui-conversation/src/client/locales.ts'
import { ChangedFileList } from '../src/client/tool/components/ChangedFileList.tsx'
import { changedFilesModel } from '../src/client/tool/models/changed-files-model.ts'

afterEach(cleanup)

function completed(meta?: unknown, isError = false): ToolResultNode {
  return {
    kind: 'tool-result', seq: 2, time: 2, callId: 'shell-1',
    call: { name: 'pwsh', argsRaw: '{}' }, callTime: 1,
    content: [], isError, subCalls: [], ...(meta === undefined ? {} : { meta }),
  }
}

describe('files a terminal command changed', () => {
  it('reads the saved list, also from a failed command, and ignores malformed rows', () => {
    const meta = { changedFiles: { files: [null, { path: 1 }, { path: 'a', change: 'renamed' }, { path: 'b.txt', change: 'modified' }], omitted: 2 } }
    expect(changedFilesModel(completed(meta, true))).toEqual({ files: [{ path: 'b.txt', change: 'modified' }], omitted: 2 })
    for (const absent of [undefined, {}, { changedFiles: { files: 'x' } }, { changedFiles: { files: [] } }]) {
      expect(changedFilesModel(completed(absent))).toBeNull()
    }
    expect(changedFilesModel({ callId: 'c', name: 'pwsh', argsRaw: '{}', turn: 1, step: 1, time: 1, subCalls: [] })).toBeNull()
  })

  it('opens a surviving file and leaves a deleted one as text', () => {
    const onOpenFile = vi.fn()
    render(<ChangedFileList
      changes={{ files: [{ path: 'notas.txt', change: 'modified' }, { path: 'viejo.txt', change: 'deleted' }], omitted: 3 }}
      onOpenFile={onOpenFile}
      t={makeTranslate(es)}
    />)
    fireEvent.click(screen.getByRole('button', { name: 'notas.txt' }))
    expect(onOpenFile).toHaveBeenCalledWith('notas.txt')
    expect(screen.queryByRole('button', { name: 'viejo.txt' })).toBeNull()
    expect(screen.getByText('Modificado')).toBeTruthy()
    expect(screen.getByText('y 3 más')).toBeTruthy()
  })
})
