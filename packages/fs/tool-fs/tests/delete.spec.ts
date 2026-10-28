/**
 * `delete` over the real local backend in a private temporary directory: guards from the
 * observation policy, provider refusals, sandbox fencing, validated rollback, and presentation.
 * Assertions read the directory back rather than trusting tool messages.
 */

import { afterEach, describe, expect, it } from 'vitest'
import { lstat, mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renderPrompt } from '@eddym06/traceagent-system-prompt'
import { formatDeleteOutput, parseDeleteArgs } from '../src/delete.ts'
import { mountRealFs, resultText } from './real-fs-harness.ts'
import type { RealFs } from './real-fs-harness.ts'

let fixture: RealFs | undefined

afterEach(async () => {
  await fixture?.dispose()
  fixture = undefined
})

async function exists(path: string): Promise<boolean> {
  return await stat(path).then(() => true, () => false)
}

/** Whether this environment may create symbolic links (Windows needs a privilege). */
async function canSymlink(directory: string): Promise<boolean> {
  return await symlink(join(directory, 'probe-target'), join(directory, 'probe-link')).then(() => true, () => false)
}

describe('delete argument parsing and formatting', () => {
  it('accepts a path and rejects a blank one', () => {
    expect(parseDeleteArgs({ file_path: 'a.txt' })).toEqual({ filePath: 'a.txt' })
    expect(() => parseDeleteArgs({ file_path: '   ' })).toThrow('file_path must be a non-empty string')
  })

  it('formats the confirmation envelope', () => {
    expect(formatDeleteOutput('/w/a.txt')).toBe('<path>/w/a.txt</path>\n<type>file</type>\n<content>\nDeleted file\n</content>')
  })
})

describe('delete with the observation policy', () => {
  it('removes a file that was read and records its absence', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call, ctx } = fixture
    await writeFile(join(dir, 'borrame.txt'), 'bye\n')
    const observed: unknown[] = []
    ctx.on('fs/observed', (_target, observation) => { observed.push(observation) })
    expect((await call('read', { file_path: 'borrame.txt' })).isError).toBe(false)

    const result = await call('delete', { file_path: 'borrame.txt' })

    expect(result.isError).toBe(false)
    expect(resultText(result)).toBe(formatDeleteOutput(join(dir, 'borrame.txt')))
    expect(await exists(join(dir, 'borrame.txt'))).toBe(false)
    expect(observed.at(-1)).toEqual({ kind: 'absent' })
    // The recorded absence lets the file be created again without a read.
    expect((await call('write', { file_path: 'borrame.txt', content: 'back' })).isError).toBe(false)
    expect(await readFile(join(dir, 'borrame.txt'), 'utf8')).toBe('back')
  })

  it('refuses a file that was never read and leaves it in place', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'keep')

    const result = await call('delete', { file_path: 'a.txt' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_OBSERVED' } })
    expect(resultText(result)).toBe(`Error: cannot modify "${join(dir, 'a.txt')}": file has not been read — read the file, then retry`)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('keep')
  })

  it('refuses a file that changed since it was read, with the re-read remedy', async () => {
    fixture = await mountRealFs({ policy: true })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'one')
    await call('read', { file_path: 'a.txt' })
    await writeFile(join(dir, 'a.txt'), 'changed elsewhere')

    const result = await call('delete', { file_path: 'a.txt' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_STALE_VERSION' } })
    expect(resultText(result)).toContain('file changed since it was read')
    expect(resultText(result)).toContain('re-read the file, then retry')
    expect(await exists(join(dir, 'a.txt'))).toBe(true)
  })

  it('reports a file already known to be absent as not found', async () => {
    fixture = await mountRealFs({ policy: true })
    const { call } = fixture
    expect((await call('read', { file_path: 'missing.txt' })).isError).toBe(true)

    const result = await call('delete', { file_path: 'missing.txt' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_FOUND' } })
  })
})

describe('delete without a policy', () => {
  it('removes an unread file unconditionally', async () => {
    fixture = await mountRealFs()
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'x')

    expect((await call('delete', { file_path: 'a.txt' })).isError).toBe(false)

    expect(await exists(join(dir, 'a.txt'))).toBe(false)
  })

  it('reports a missing file as FS_NOT_FOUND', async () => {
    fixture = await mountRealFs()

    const result = await fixture.call('delete', { file_path: 'missing.txt' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_FOUND' } })
    expect(resultText(result)).toContain('file no longer exists')
  })

  it('refuses a directory and keeps its contents', async () => {
    fixture = await mountRealFs()
    const { dir, call } = fixture
    await mkdir(join(dir, 'folder'))
    await writeFile(join(dir, 'folder', 'inner.txt'), 'inner')

    const result = await call('delete', { file_path: 'folder' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_REGULAR_FILE' } })
    expect(await readFile(join(dir, 'folder', 'inner.txt'), 'utf8')).toBe('inner')
  })

  it('refuses a live symbolic link and keeps both the link and the file it names', async (context) => {
    fixture = await mountRealFs()
    const { dir, call } = fixture
    if (!await canSymlink(dir)) context.skip()
    await writeFile(join(dir, 'target.txt'), 'target')
    await symlink(join(dir, 'target.txt'), join(dir, 'link.txt'))

    const result = await call('delete', { file_path: 'link.txt' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_REGULAR_FILE' } })
    expect(await readFile(join(dir, 'target.txt'), 'utf8')).toBe('target')
    expect((await lstat(join(dir, 'link.txt'))).isSymbolicLink()).toBe(true)
  })

  it('refuses a path the backend reports as a symbolic link without touching the file it names', async () => {
    fixture = await mountRealFs()
    const { dir, call, ctx } = fixture
    await writeFile(join(dir, 'target.txt'), 'target')
    const files = ctx.fs as unknown as { lstat: (...args: unknown[]) => Promise<unknown> }
    const original = files.lstat.bind(files)
    // Windows cannot create a link without a privilege, so the backend answer is stubbed.
    files.lstat = async () => ({ type: 'symlink', version: 'stub' })
    try {
      const result = await call('delete', { file_path: 'target.txt' })

      expect(result.isError).toBe(true)
      expect(result.error).toMatchObject({ info: { code: 'FS_NOT_REGULAR_FILE' } })
      expect(resultText(result)).toContain('symbolic link')
    } finally {
      files.lstat = original
    }
    expect(await readFile(join(dir, 'target.txt'), 'utf8')).toBe('target')
  })

  it('refuses a dangling symbolic link and keeps it', async (context) => {
    fixture = await mountRealFs()
    const { dir, call } = fixture
    if (!await canSymlink(dir)) context.skip()
    await symlink(join(dir, 'nowhere.txt'), join(dir, 'dangling.txt'))

    const result = await call('delete', { file_path: 'dangling.txt' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_REGULAR_FILE' } })
    expect((await lstat(join(dir, 'dangling.txt'))).isSymbolicLink()).toBe(true)
  })

  it('rejects a blank path before touching the filesystem', async () => {
    fixture = await mountRealFs()

    const result = await fixture.call('delete', { file_path: ' ' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('file_path must be a non-empty string')
  })
})

describe('delete under a confining backend', () => {
  it('is denied in read-only mode with the shared sandbox marker, and keeps the file', async () => {
    fixture = await mountRealFs({ sandbox: 'read-only' })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'x')

    const result = await call('delete', { file_path: 'a.txt' })

    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_SANDBOX_DENIED' } })
    expect(resultText(result)).toContain('[sandbox: file access denied under read-only mode]')
    expect(await exists(join(dir, 'a.txt'))).toBe(true)
  })

  it('is allowed in workspace-write mode and stamps the standing mode', async () => {
    fixture = await mountRealFs({ sandbox: 'workspace-write' })
    const { dir, call, stamped } = fixture
    await writeFile(join(dir, 'a.txt'), 'x')

    expect((await call('delete', { file_path: 'a.txt' })).isError).toBe(false)

    expect(await exists(join(dir, 'a.txt'))).toBe(false)
    expect(stamped().map(policy => policy?.mode)).toEqual(['workspace-write'])
  })

  it('advertises the escalation fields only under a confining backend', async () => {
    fixture = await mountRealFs({ sandbox: 'workspace-write' })
    const schema = fixture.ctx.tools.schemas().find(entry => entry.name === 'delete') as unknown as { parameters: { properties: Record<string, unknown> } }
    expect(Object.keys(schema.parameters.properties).sort()).toEqual(['file_path', 'justification', 'sandbox_permissions'])
    await fixture.dispose()

    fixture = await mountRealFs()
    const plain = fixture.ctx.tools.schemas().find(entry => entry.name === 'delete') as unknown as { parameters: { properties: Record<string, unknown> } }
    expect(Object.keys(plain.parameters.properties)).toEqual(['file_path'])
  })
})

describe('delete with validation checks', () => {
  const accept = { name: 'accept', argv: [process.execPath, '-e', 'process.exit(0)'] }
  const reject = { name: 'reject', argv: [process.execPath, '-e', "console.error('build broke'); process.exit(3)"] }

  it('keeps a deletion that passes the checks', async () => {
    fixture = await mountRealFs({ checks: [accept] })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'x')

    expect((await call('delete', { file_path: 'a.txt' })).isError).toBe(false)

    expect(await exists(join(dir, 'a.txt'))).toBe(false)
  }, 30_000)

  it('restores the file when a check fails, and names the check', async () => {
    fixture = await mountRealFs({ checks: [reject] })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'precious\n')

    const result = await call('delete', { file_path: 'a.txt' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('reject exited with exit code 3')
    expect(resultText(result)).toContain('build broke')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('precious\n')
  }, 30_000)

  it('tells the model which checks a deletion already ran', async () => {
    fixture = await mountRealFs({ checks: [accept] })

    const prompt = renderPrompt(await fixture.ctx.systemPrompt.assemble())

    expect(prompt).toContain('Use the delete tool')
    expect(prompt).toContain('`accept`')
    expect(prompt).toContain('do not re-run those checks by hand after deleting')
  }, 30_000)
})

describe('delete presentation', () => {
  it('shows a generic delete card with a follow-along location', async () => {
    fixture = await mountRealFs()

    expect(fixture.ctx.tools.get('delete')?.presentCall?.({ file_path: 'src/old.ts' })).toEqual({
      card: 'generic',
      title: 'Delete src/old.ts',
      kind: 'delete',
      locations: [{ path: 'src/old.ts' }],
    })
  })
})
