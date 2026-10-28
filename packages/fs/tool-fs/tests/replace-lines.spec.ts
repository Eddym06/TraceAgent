/**
 * `replace_lines`: the pure line splice (terminators, ranges, expected text), argument parsing and
 * wording, and the tool over the real local backend in a private temporary directory. Assertions
 * read bytes back from disk.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renderPrompt } from '@eddym06/traceagent-system-prompt'
import type { ToolResult } from '@eddym06/traceagent-tools'
import {
  formatReplaceLinesOutput,
  parseReplaceLinesArgs,
  replacementLines,
  spliceLines,
} from '../src/replace-lines.ts'
import { mountRealFs, resultText } from './real-fs-harness.ts'
import type { RealFs } from './real-fs-harness.ts'

let fixture: RealFs | undefined

afterEach(async () => {
  await fixture?.dispose()
  fixture = undefined
})

describe('replacementLines', () => {
  it('reads an empty string as no lines and one trailing newline as a terminator', () => {
    expect(replacementLines('')).toEqual([])
    expect(replacementLines('x')).toEqual(['x'])
    expect(replacementLines('x\n')).toEqual(['x'])
    expect(replacementLines('x\ny\r\nz\n')).toEqual(['x', 'y', 'z'])
    expect(replacementLines('\n')).toEqual([''])
    expect(replacementLines('x\n\n')).toEqual(['x', ''])
  })
})

describe('spliceLines', () => {
  const file = 'one\ntwo\nthree\nfour\n'

  it('replaces a range with more, fewer, or equally many lines', () => {
    expect(spliceLines(file, 2, 3, 'A\nB\nC').content).toBe('one\nA\nB\nC\nfour\n')
    expect(spliceLines(file, 2, 3, 'only').content).toBe('one\nonly\nfour\n')
    expect(spliceLines(file, 2, 2, 'TWO\n').content).toBe('one\nTWO\nthree\nfour\n')
    expect(spliceLines(file, 2, 3, 'A\nB')).toEqual({ content: 'one\nA\nB\nfour\n', totalLines: 4, insertedLines: 2 })
  })

  it('deletes a range when the replacement is empty', () => {
    expect(spliceLines(file, 2, 3, '').content).toBe('one\nfour\n')
    expect(spliceLines(file, 1, 1, '').content).toBe('two\nthree\nfour\n')
    expect(spliceLines(file, 4, 4, '').content).toBe('one\ntwo\nthree\n')
  })

  it('leaves an empty file when every line is deleted', () => {
    expect(spliceLines(file, 1, 4, '').content).toBe('')
  })

  it('keeps a missing final newline missing', () => {
    expect(spliceLines('a\nb\nc', 3, 3, 'C').content).toBe('a\nb\nC')
    expect(spliceLines('a\nb\nc', 2, 3, 'x\ny\n').content).toBe('a\nx\ny')
    expect(spliceLines('a\nb\nc', 1, 1, 'A').content).toBe('A\nb\nc')
  })

  it('removes the terminator the deleted unterminated last line was hanging on', () => {
    expect(spliceLines('a\nb\nc', 3, 3, '').content).toBe('a\nb')
    expect(spliceLines('a\nb\nc', 2, 3, '').content).toBe('a')
    expect(spliceLines('only', 1, 1, '').content).toBe('')
  })

  it('writes new lines with CRLF in a CRLF file', () => {
    expect(spliceLines('a\r\nb\r\nc\r\n', 2, 2, 'X\nY').content).toBe('a\r\nX\r\nY\r\nc\r\n')
    expect(spliceLines('a\r\nb\r\nc\r\n', 2, 3, '').content).toBe('a\r\n')
    expect(spliceLines('a\r\nb\r\nc', 3, 3, 'C\r\nD').content).toBe('a\r\nb\r\nC\r\nD')
  })

  it('writes new lines with LF in a file that is mostly LF and leaves other lines untouched', () => {
    expect(spliceLines('a\r\nb\nc\nd\n', 2, 3, 'X\nY\nZ').content).toBe('a\r\nX\nY\nZ\nd\n')
  })

  it('accepts the exact current text as expected_text, with either newline style and a final newline', () => {
    expect(spliceLines('a\r\nb\r\nc\r\n', 1, 2, 'Q', 'a\nb').content).toBe('Q\r\nc\r\n')
    expect(spliceLines(file, 2, 3, 'Q', 'two\r\nthree\r\n').content).toBe('one\nQ\nfour\n')
  })

  it('rejects a mismatching expected_text and shows the real lines with their numbers', () => {
    expect(() => spliceLines(file, 2, 3, 'Q', 'two\nTHREE'))
      .toThrow('expected_text does not match lines 2-3; the current lines are:\n2: two\n3: three')
  })

  it('rejects ranges outside the file', () => {
    expect(() => spliceLines(file, 5, 5, 'x')).toThrow('start_line 5 is beyond the end of the file (4 lines)')
    expect(() => spliceLines(file, 3, 9, 'x')).toThrow('end_line 9 is beyond the end of the file (4 lines)')
    expect(() => spliceLines('solo\n', 2, 2, 'x')).toThrow('start_line 2 is beyond the end of the file (1 line)')
    expect(() => spliceLines('', 1, 1, 'x')).toThrow('start_line 1 is beyond the end of the file (0 lines)')
  })
})

describe('parseReplaceLinesArgs', () => {
  const base = { file_path: 'a.txt', start_line: 2, end_line: 3 }

  it('defaults new_text to the empty string and keeps expected_text', () => {
    expect(parseReplaceLinesArgs(base)).toEqual({ filePath: 'a.txt', startLine: 2, endLine: 3, newText: '', expectedText: undefined })
    expect(parseReplaceLinesArgs({ ...base, new_text: 'x', expected_text: 'y' }))
      .toEqual({ filePath: 'a.txt', startLine: 2, endLine: 3, newText: 'x', expectedText: 'y' })
  })

  it('rejects a blank path, non-integer or non-positive lines, and an inverted range', () => {
    expect(() => parseReplaceLinesArgs({ ...base, file_path: ' ' })).toThrow('file_path must be a non-empty string')
    expect(() => parseReplaceLinesArgs({ ...base, start_line: 0 })).toThrow('start_line must be a positive integer')
    expect(() => parseReplaceLinesArgs({ ...base, start_line: 1.5 })).toThrow('start_line must be a positive integer')
    expect(() => parseReplaceLinesArgs({ ...base, end_line: 1 })).toThrow('end_line must be an integer greater than or equal to start_line')
    expect(() => parseReplaceLinesArgs({ ...base, end_line: 3.5 })).toThrow('end_line must be an integer greater than or equal to start_line')
  })
})

describe('formatReplaceLinesOutput', () => {
  it('names the action and how later line numbers moved', () => {
    expect(formatReplaceLinesOutput('/w/a.txt', 2, 3, 2)).toBe('The file /w/a.txt has been updated: replaced lines 2-3 with 2 lines.')
    expect(formatReplaceLinesOutput('/w/a.txt', 4, 4, 1)).toBe('The file /w/a.txt has been updated: replaced line 4 with 1 line.')
    expect(formatReplaceLinesOutput('/w/a.txt', 2, 5, 1))
      .toBe('The file /w/a.txt has been updated: replaced lines 2-5 with 1 line. Line numbers after line 5 moved by -3.')
    expect(formatReplaceLinesOutput('/w/a.txt', 2, 2, 3))
      .toBe('The file /w/a.txt has been updated: replaced line 2 with 3 lines. Line numbers after line 2 moved by +2.')
    expect(formatReplaceLinesOutput('/w/a.txt', 2, 4, 0))
      .toBe('The file /w/a.txt has been updated: deleted lines 2-4. Line numbers after line 4 moved by -3.')
  })
})

describe('replace_lines with the observation policy', () => {
  it('replaces a range of a file that was read and reports the shift', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\nthree\nfour\n')
    await call('read', { file_path: 'a.txt' })

    const result = await call('replace_lines', { file_path: 'a.txt', start_line: 2, end_line: 3, new_text: 'TWO\nTHREE\nTHREE-B' })

    expect(result.isError).toBe(false)
    expect(resultText(result)).toBe(`The file ${join(dir, 'a.txt')} has been updated: replaced lines 2-3 with 3 lines. Line numbers after line 3 moved by +1.`)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\nTWO\nTHREE\nTHREE-B\nfour\n')
  })

  it('deletes lines when new_text is omitted, and a following call may continue without a read', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\nthree\nfour\n')
    await call('read', { file_path: 'a.txt' })

    expect((await call('replace_lines', { file_path: 'a.txt', start_line: 2, end_line: 3 })).isError).toBe(false)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\nfour\n')
    // The tool recorded the version it wrote, so the next call is authorised.
    expect((await call('replace_lines', { file_path: 'a.txt', start_line: 2, end_line: 2, new_text: 'FOUR' })).isError).toBe(false)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\nFOUR\n')
  })

  it('empties the file but keeps it when every line is deleted', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\n')
    await call('read', { file_path: 'a.txt' })

    expect((await call('replace_lines', { file_path: 'a.txt', start_line: 1, end_line: 2 })).isError).toBe(false)

    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('')
  })

  it('preserves CRLF line endings and a missing final newline byte for byte', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\r\ntwo\r\nthree')
    await call('read', { file_path: 'a.txt' })

    expect((await call('replace_lines', { file_path: 'a.txt', start_line: 2, end_line: 3, new_text: 'X\nY\nZ' })).isError).toBe(false)

    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\r\nX\r\nY\r\nZ')
  })

  it('writes nothing and shows the actual lines when expected_text does not match', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\nthree\n')
    await call('read', { file_path: 'a.txt' })

    const result = await call('replace_lines', { file_path: 'a.txt', start_line: 2, end_line: 3, new_text: 'X', expected_text: 'two\nTHREE' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('expected_text does not match lines 2-3; the current lines are:\n2: two\n3: three')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n')
  })

  it('applies the change when expected_text matches', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\nthree\n')
    await call('read', { file_path: 'a.txt' })

    const result = await call('replace_lines', { file_path: 'a.txt', start_line: 2, end_line: 2, new_text: '2', expected_text: 'two' })

    expect(result.isError).toBe(false)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\n2\nthree\n')
  })

  it('rejects ranges past the end of the file without writing', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\n')
    await call('read', { file_path: 'a.txt' })

    const result = await call('replace_lines', { file_path: 'a.txt', start_line: 2, end_line: 3, new_text: 'x' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('end_line 3 is beyond the end of the file (2 lines)')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\ntwo\n')
  })

  it('refuses a file that was never read, whatever expected_text says', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\n')

    const result = await call('replace_lines', { file_path: 'a.txt', start_line: 1, end_line: 1, new_text: 'x', expected_text: 'wrong' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_OBSERVED' } })
    expect(resultText(result)).toBe(`Error: cannot modify "${join(dir, 'a.txt')}": file has not been read — read the file, then retry`)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\ntwo\n')
  })

  it('refuses a file that changed since it was read, with the re-read remedy', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\n')
    await call('read', { file_path: 'a.txt' })
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\nthree\n')

    const result = await call('replace_lines', { file_path: 'a.txt', start_line: 1, end_line: 1, new_text: 'x' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_STALE_VERSION' } })
    expect(resultText(result)).toContain('re-read the file, then retry')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n')
  })
})

describe('replace_lines without a policy', () => {
  it('edits an unread file under the version it just observed', async () => {
    fixture = await mountRealFs()
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\n')

    expect((await call('replace_lines', { file_path: 'a.txt', start_line: 2, end_line: 2, new_text: 'TWO' })).isError).toBe(false)

    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\nTWO\n')
  })

  it('fails as stale instead of losing a change made between the read and the write', async () => {
    fixture = await mountRealFs()
    const { dir, call, ctx } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\n')
    const readText = ctx.fs.readText.bind(ctx.fs)
    vi.spyOn(ctx.fs, 'readText').mockImplementationOnce(async (target, signal) => {
      const content = await readText(target, signal)
      await writeFile(join(dir, 'a.txt'), 'one\ntwo\nconcurrent\n')
      return content
    })

    const result = await call('replace_lines', { file_path: 'a.txt', start_line: 1, end_line: 1, new_text: 'x' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_STALE_VERSION' } })
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\ntwo\nconcurrent\n')
  })

  it('reports a missing file as FS_NOT_FOUND and never creates it', async () => {
    fixture = await mountRealFs()
    const { dir, call } = fixture

    const result = await call('replace_lines', { file_path: 'missing.txt', start_line: 1, end_line: 1, new_text: 'x' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_FOUND' } })
    expect(resultText(result)).toContain('not found')
    await expect(readFile(join(dir, 'missing.txt'), 'utf8')).rejects.toThrow(/ENOENT/)
  })

  it('refuses a directory', async () => {
    fixture = await mountRealFs()
    const { dir, call } = fixture
    await mkdir(join(dir, 'folder'))

    const result = await call('replace_lines', { file_path: 'folder', start_line: 1, end_line: 1, new_text: 'x' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_REGULAR_FILE' } })
  })

  it('refuses a binary file', async () => {
    fixture = await mountRealFs()
    const { dir, call } = fixture
    await writeFile(join(dir, 'bin'), Buffer.from([0x00, 0x01, 0x02, 0x0a]))

    const result = await call('replace_lines', { file_path: 'bin', start_line: 1, end_line: 1, new_text: 'x' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_TEXT' } })
    expect([...await readFile(join(dir, 'bin'))]).toEqual([0, 1, 2, 10])
  })

  it('rejects invalid arguments before touching the file', async () => {
    fixture = await mountRealFs()
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\n')

    const result = await call('replace_lines', { file_path: 'a.txt', start_line: 3, end_line: 2 })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('end_line must be an integer greater than or equal to start_line')
  })
})

describe('replace_lines under a confining backend', () => {
  it('is denied in read-only mode with the shared sandbox marker, and keeps the file', async () => {
    fixture = await mountRealFs({ sandbox: 'read-only' })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\n')

    const result = await call('replace_lines', { file_path: 'a.txt', start_line: 1, end_line: 1, new_text: 'x' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_SANDBOX_DENIED' } })
    expect(resultText(result)).toContain('[sandbox: file access denied under read-only mode]')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\n')
  })

  it('is allowed in workspace-write mode and stamps the standing mode', async () => {
    fixture = await mountRealFs({ sandbox: 'workspace-write' })
    const { dir, call, stamped } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\n')

    expect((await call('replace_lines', { file_path: 'a.txt', start_line: 1, end_line: 1, new_text: 'x' })).isError).toBe(false)

    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('x\n')
    expect(stamped().map(policy => policy?.mode)).toEqual(['workspace-write'])
  })

  it('advertises the escalation fields next to the range fields', async () => {
    fixture = await mountRealFs({ sandbox: 'workspace-write' })
    const schema = fixture.ctx.tools.schemas().find(entry => entry.name === 'replace_lines') as unknown as { parameters: { properties: Record<string, unknown> } }
    expect(Object.keys(schema.parameters.properties).sort())
      .toEqual(['end_line', 'expected_text', 'file_path', 'justification', 'new_text', 'sandbox_permissions', 'start_line'])
  })
})

describe('replace_lines with validation checks', () => {
  const reject = { name: 'reject', argv: [process.execPath, '-e', "console.error('build broke'); process.exit(3)"] }

  it('restores the previous lines when a check fails', async () => {
    fixture = await mountRealFs({ checks: [reject] })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one\ntwo\n')

    const result = await call('replace_lines', { file_path: 'a.txt', start_line: 2, end_line: 2, new_text: 'broken' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('reject exited with exit code 3')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one\ntwo\n')
  }, 30_000)

  it('tells the model which checks a change already ran', async () => {
    fixture = await mountRealFs({ checks: [reject] })

    const prompt = renderPrompt(await fixture.ctx.systemPrompt.assemble())

    expect(prompt).toContain('Use the replace_lines tool')
    expect(prompt).toContain('`reject`')
    expect(prompt).toContain('do not re-run those checks by hand after editing')
  }, 30_000)
})

describe('replace_lines presentation', () => {
  it('attaches the applied hunk and its line delta as result meta', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'a\nb\nc\nOLD\nd\ne\nf\n')
    await call('read', { file_path: 'a.txt' })

    const result = await call('replace_lines', { file_path: 'a.txt', start_line: 4, end_line: 4, new_text: 'NEW' })

    expect(result.meta).toEqual({
      diffs: [{ path: 'a.txt', oldText: 'a\nb\nc\nOLD\nd\ne\nf', newText: 'a\nb\nc\nNEW\nd\ne\nf' }],
      fileDeltas: [{ path: 'a.txt', linesAdded: 1, linesRemoved: 1 }],
    })
  })

  it('shows a diff card for the call, titled by the action and range', async () => {
    fixture = await mountRealFs()
    const tool = fixture.ctx.tools.get('replace_lines')
    expect(tool?.presentCall?.({ file_path: 'a.ts', start_line: 2, end_line: 4, new_text: 'x', expected_text: 'old' })).toEqual({
      card: 'diff',
      title: 'Replace lines 2-4 of a.ts',
      diffs: [{ path: 'a.ts', oldText: 'old', newText: 'x' }],
      locations: [{ path: 'a.ts', line: 2 }],
    })
    expect(tool?.presentCall?.({ file_path: 'a.ts', start_line: 7, end_line: 7 })).toEqual({
      card: 'diff',
      title: 'Delete line 7 of a.ts',
      diffs: [{ path: 'a.ts', oldText: null, newText: '' }],
      locations: [{ path: 'a.ts', line: 7 }],
    })
    expect(tool?.presentCall?.({ file_path: 'a.ts', start_line: 7, end_line: 7, new_text: '' })).toMatchObject({ title: 'Delete line 7 of a.ts' })
  })

  it('turns applied metadata into a result card and declines errors and malformed metadata', async () => {
    fixture = await mountRealFs()
    const tool = fixture.ctx.tools.get('replace_lines')
    const args = { file_path: 'a.ts', start_line: 1, end_line: 1 }
    const diffs = [{ path: 'a.ts', oldText: 'a', newText: 'b' }]
    const success = (meta: unknown) => ({ isError: false, content: [], meta }) as unknown as ToolResult

    expect(tool?.presentResult?.(args, success({ diffs }))).toEqual({ card: 'diff', title: 'Edit a.ts', diffs })
    expect(tool?.presentResult?.(args, success(undefined))).toBeUndefined()
    expect(tool?.presentResult?.(args, { isError: true, content: [], meta: { diffs } })).toBeUndefined()
  })
})
