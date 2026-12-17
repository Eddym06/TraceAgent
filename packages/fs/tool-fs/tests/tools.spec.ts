/**
 * Consumer API tests over a fake provider and the real policy collaborator: schemas,
 * validation, formatting, typed errors, intent dispatch, and observation-driven authorization.
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { CodeRuntime } from '@eddym06/traceagent-code-runtime'
import { createScope, type Scope } from '@eddym06/traceagent-scope'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { turnBoundaryProjectionDefinition } from '@eddym06/traceagent-agent-loop'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt, { renderPrompt } from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { type ToolResult } from '@eddym06/traceagent-tools'
import { FileSystem, FsError, FsTargetKey, FsVersion } from '@eddym06/traceagent-fs'
import type {
  FsDirEntry,
  FsEditOutcome,
  FsEditRequest,
  FsInfo,
  FsPathInfo,
  FsTarget,
  FsWriteIntent,
  FsBytesWriteOutcome,
  FsWriteOutcome,
} from '@eddym06/traceagent-fs'
import * as FsPolicy from '@eddym06/traceagent-fs-observation-policy'
import * as ToolFs from '@eddym06/traceagent-tool-fs'
import { STREAM_MIN_SIZE } from '../src/read.ts'
import { formatReadOutput } from '../src/read-render.ts'
import type { FileReadOutcome } from '../src/read-render.ts'
import { sessionCwd } from '../src/session-cwd.ts'
import { SharedReadText } from '../src/read-shared.ts'
import ApprovalService from '@eddym06/traceagent-user-approval'
import type { SandboxExecutionPolicy, SandboxMode } from '@eddym06/traceagent-sandbox'
import SandboxPolicyService from '@eddym06/traceagent-sandbox-policy'
import { SessionId, SessionLogOffset, SessionSeq } from '@eddym06/traceagent-session'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import Lsp, { LspProviderId } from '@eddym06/traceagent-lsp'

const testToolSignal = new AbortController().signal

/** An in-memory fake provider; a test can arm a rejection on any primitive. */
class FakeFs extends FileSystem {
  files = new Map<string, string>()
  versions = new Map<string, FsVersion>()
  rejectWith?: FsError
  writeIntents: (FsWriteIntent | undefined)[] = []
  editIntents: ({ version: FsVersion } | undefined)[] = []

  private throwIfArmed(): void {
    if (this.rejectWith) throw this.rejectWith
  }

  override async resolve(path: string): Promise<FsTarget> {
    return { targetKey: FsTargetKey(`key:${path}`), displayPath: `/abs/${path}` }
  }
  override processPath(target: FsTarget): string { return String(target.targetKey) }
  override fileUrl(target: FsTarget): string { return `file://${target.targetKey}` }
  override contains(parent: FsTarget, child: FsTarget): boolean {
    return child.targetKey === parent.targetKey || String(child.targetKey).startsWith(`${parent.targetKey}/`)
  }
  override async stat(target: FsTarget): Promise<FsInfo | undefined> {
    this.throwIfArmed()
    const content = this.files.get(target.targetKey)
    if (content === undefined) return undefined
    return { version: this.versions.get(target.targetKey) ?? FsVersion('v1'), type: 'file', size: content.length }
  }
  override async lstat(path: string): Promise<FsPathInfo | undefined> {
    const content = this.files.get(`key:${path}`)
    if (content === undefined) return undefined
    return { version: FsVersion('v1'), type: 'file', size: content.length }
  }
  override async readText(target: FsTarget): Promise<string> {
    return this.files.get(target.targetKey) ?? ''
  }
  override async streamText(target: FsTarget): Promise<AsyncIterable<string>> {
    const content = this.files.get(target.targetKey) ?? ''
    return (async function* () { yield content })()
  }
  override async readBytes(target: FsTarget, _signal: AbortSignal | undefined, maxBytes: number): Promise<Uint8Array> {
    const bytes = new TextEncoder().encode(this.files.get(target.targetKey) ?? '')
    if (bytes.length > maxBytes) {
      throw new FsError(`too large: ${target.displayPath}`, 'FS_TOO_LARGE')
    }
    return bytes
  }
  override async readByteRange(target: FsTarget, range: { offset: number; length: number }): Promise<Uint8Array> {
    return new TextEncoder().encode(this.files.get(target.targetKey) ?? '').subarray(range.offset, range.offset + range.length)
  }
  override async listDir(_target: FsTarget): Promise<FsDirEntry[]> {
    return []
  }
  override async writeText(target: FsTarget, content: string, expected?: FsWriteIntent): Promise<FsWriteOutcome> {
    this.throwIfArmed()
    this.writeIntents.push(expected)
    const before = this.files.get(target.targetKey) ?? null
    this.files.set(target.targetKey, content)
    return { operation: before !== null ? 'update' : 'create', version: FsVersion('v2'), before, after: content }
  }
  override async editText(target: FsTarget, edit: FsEditRequest, expected?: { version: FsVersion }): Promise<FsEditOutcome> {
    this.throwIfArmed()
    this.editIntents.push(expected)
    const content = this.files.get(target.targetKey) ?? ''
    const after = content.split(edit.oldString).join(edit.newString)
    this.files.set(target.targetKey, after)
    return { version: FsVersion('v3'), before: content, after }
  }
  override async writeBytes(target: FsTarget, content: Uint8Array): Promise<FsBytesWriteOutcome> {
    this.throwIfArmed()
    const before = this.files.get(target.targetKey) ?? null
    this.files.set(target.targetKey, Buffer.from(content).toString('utf8'))
    return { operation: before !== null ? 'update' : 'create', version: FsVersion('v4') }
  }
  override async remove(target: FsTarget): Promise<void> {
    this.throwIfArmed()
    if (!this.files.delete(target.targetKey)) {
      throw new FsError(`cannot remove "${target.displayPath}": file no longer exists`, 'FS_NOT_FOUND')
    }
  }
}

async function setup() {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(FakeFs)
  await ctx.plugin(FsPolicy)
  await ctx.plugin(ToolFs)
  const fs = ctx.fs as FakeFs
  return { ctx, fs }
}

let callCounter = 0
function call(ctx: Context, name: string, args: unknown, agent?: object) {
  return ctx.tools.execute({
    signal: testToolSignal,
    callId: ToolCallId(`call-${++callCounter}`),
    name,
    arguments: args,
    ...agent ? { agent: agent as never } : {},
  })
}

function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(b => b.type === 'text').map(b => b.text).join('')
}

describe('session cwd resolution', () => {
  const context = (view?: { physicalRoot: string; logicalRoot: string; sessionId: string }) => ({
    get: () => view === undefined ? undefined : { get: async (id: string) => id === view.sessionId ? view : undefined },
  })
  const execution = (cwd?: string) => cwd === undefined
    ? {}
    : { agent: { session: { id: 'session', header: { cwd } } } }

  it('retains ordinary spelling, resolves parent traversal, and selects the session physical root', async () => {
    const cwd = process.cwd()
    const throughParent = `${cwd}${sep}..`
    expect(await sessionCwd(context() as never, execution() as never, 'file.txt')).toBeUndefined()
    expect(await sessionCwd(context() as never, execution(cwd) as never, 'file.txt')).toBe(cwd)
    expect(await sessionCwd(context() as never, execution(throughParent) as never, 'file.txt')).toBe(realpathSync.native(throughParent))
    const physicalRoot = join(cwd, 'isolated-view')
    expect(await sessionCwd(context({ physicalRoot, logicalRoot: cwd, sessionId: 'session' }) as never, execution(cwd) as never, 'file.txt')).toBe(physicalRoot)
    await expect(sessionCwd(context({ physicalRoot, logicalRoot: join(cwd, 'other'), sessionId: 'session' }) as never, execution(cwd) as never, 'file.txt'))
      .rejects.toThrow('does not match session')

    const root = mkdtempSync(join(tmpdir(), 'ta-tool-fs-session-cwd-'))
    const physical = join(root, 'physical')
    const link = join(root, 'link')
    try {
      mkdirSync(physical)
      symlinkSync(physical, link, process.platform === 'win32' ? 'junction' : 'dir')
      expect(await sessionCwd(context() as never, execution(link) as never, 'child.txt')).toBe(link)
      expect(await sessionCwd(context() as never, execution(link) as never, `..${sep}parent.txt`)).toBe(realpathSync.native(link))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('registration', () => {
  it('registers read, write, edit, replace_lines, delete, and the path tools', async () => {
    const { ctx } = await setup()
    expect(ctx.tools.schemas().map(s => s.name).sort()).toEqual(['copy_file', 'delete', 'edit', 'file_info', 'make_dir', 'move_file', 'read', 'replace_lines', 'write'])
  })

  it('declares read parallel-safe while write/edit remain exclusive', async () => {
    const { ctx } = await setup()
    expect(ctx.tools.executionMode({ signal: testToolSignal, callId: ToolCallId('read-safe'), name: 'read', arguments: { file_path: 'a.txt' } }))
      .toEqual({ kind: 'parallel' })
    expect(ctx.tools.executionMode({ signal: testToolSignal, callId: ToolCallId('write-exclusive'), name: 'write', arguments: { file_path: 'a.txt', content: 'x' } }))
      .toEqual({ kind: 'exclusive' })
    expect(ctx.tools.executionMode({ signal: testToolSignal, callId: ToolCallId('edit-exclusive'), name: 'edit', arguments: { file_path: 'a.txt', old_string: 'x', new_string: 'y' } }))
      .toEqual({ kind: 'exclusive' })
  })

  it('registers prompt sections for each tool', async () => {
    const { ctx } = await setup()
    const prompt = renderPrompt(await ctx.systemPrompt.assemble())
    expect(prompt).toContain('Use the read tool')
    expect(prompt).toContain('Use the write tool')
    expect(prompt).toContain('Use the edit tool')
  })

  it('stays pending until ctx.fs exists (inject)', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(ToolFs) // no fs provider
    expect(ctx.tools.schemas()).toHaveLength(0)
  })

  it('unregisters everything on fiber disposal (HMR safety)', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(FakeFs)
    await ctx.plugin(FsPolicy)
    const fiber = await ctx.plugin(ToolFs)
    // Each tool contributes BOTH a schema and a prompt section; disposal must
    // withdraw both, not just the schemas.
    expect(ctx.tools.schemas()).toHaveLength(9)
    const sectionNames = (a: { sections: { name: string }[] }) => a.sections.map(s => s.name).sort()
    expect(sectionNames(await ctx.systemPrompt.assemble())).toEqual(['deployment:persona-prefix', 'deployment:persona-suffix', 'harness:identity', 'tool:delete', 'tool:edit', 'tool:path-ops', 'tool:read', 'tool:replace_lines', 'tool:write'])
    await fiber.dispose()
    expect(ctx.tools.schemas()).toHaveLength(0)
    // Only the system-prompt plugin's own built-in sections remain.
    expect(sectionNames(await ctx.systemPrompt.assemble())).toEqual(['deployment:persona-prefix', 'deployment:persona-suffix', 'harness:identity'])
  })
})

describe('read tool', () => {
  it('formats line-numbered content with a footer', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:a.txt', 'hello\nworld')
    const result = await call(ctx, 'read', { file_path: 'a.txt' })
    expect(result.isError).toBe(false)
    if (result.isError) throw new Error('expected read success')
    expect(result.value).toEqual({
      path: '/abs/a.txt',
      offset: 1,
      lines: [{ number: 1, text: 'hello' }, { number: 2, text: 'world' }],
      totalLines: 2,
    })
    expect(text(result)).toBe(`<path>/abs/a.txt</path>
<type>file</type>
<content>
1: hello
2: world

(End of file - total 2 lines)
</content>`)
  })

  it('returns an explicit empty canonical line window for an empty file', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:empty.txt', '')
    const result = await call(ctx, 'read', { file_path: 'empty.txt' })
    if (result.isError) throw new Error('expected empty read success')
    expect(result.value).toEqual({ path: '/abs/empty.txt', offset: 1, lines: [], totalLines: 0 })
    expect(text(result)).toContain('(End of file - total 0 lines)')
  })

  it('rejects a non-positive offset via arg validation', async () => {
    const { ctx } = await setup()
    const result = await call(ctx, 'read', { file_path: 'a.txt', offset: 0 })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('offset must be a positive integer')
  })

  it('rejects a fractional offset and a zero/negative limit', async () => {
    const { ctx } = await setup()
    for (const args of [
      { file_path: 'a.txt', offset: 1.5 },
      { file_path: 'a.txt', limit: 0 },
      { file_path: 'a.txt', limit: -3 },
    ]) {
      const result = await call(ctx, 'read', args)
      expect(result.isError, JSON.stringify(args)).toBe(true)
      expect(text(result)).toMatch(/must be a positive integer/)
    }
  })

  it('rejects a non-JSON numeric offset before tool-specific validation', async () => {
    const { ctx } = await setup()
    const result = await call(ctx, 'read', { file_path: 'a.txt', offset: Number.NaN })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('tool execution arguments must be losslessly JSON-serializable')
  })

  it('rejects a limit above the cap', async () => {
    const { ctx } = await setup()
    const result = await call(ctx, 'read', { file_path: 'a.txt', limit: 99999 })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('less than or equal to 2000')
  })

  it('rejects a blank file_path', async () => {
    const { ctx } = await setup()
    const result = await call(ctx, 'read', { file_path: '   ' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('file_path must be a non-empty string')
  })

  it('records observed state so a follow-up edit by the same session is authorized', async () => {
    const { ctx, fs } = await setup()
    const session = { header: {} }
    fs.files.set('key:a.txt', 'hello')
    expect((await call(ctx, 'read', { file_path: 'a.txt' }, { session })).isError).toBe(false)
    const edited = await call(ctx, 'edit', { file_path: 'a.txt', old_string: 'hello', new_string: 'bye' }, { session })
    expect(edited.isError).toBe(false)
    expect(fs.editIntents).toEqual([{ version: 'v1' }])
  })

  it('propagates FS_NOT_FOUND for an absent file', async () => {
    const { ctx } = await setup()
    const result = await call(ctx, 'read', { file_path: 'missing.txt' })
    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_FOUND' } })
  })

  it('rejects a non-regular target', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:d', '')
    fs.stat = async () => ({ version: FsVersion('v1'), type: 'directory' })
    const result = await call(ctx, 'read', { file_path: 'd' })
    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_REGULAR_FILE' } })
  })

  it('streams a large file (size at/above the cap) instead of reading whole', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:big.txt', 'alpha\nbeta')
    const readSpy = vi.spyOn(fs, 'readText')
    const streamSpy = vi.spyOn(fs, 'streamText')
    fs.stat = async () => ({ version: FsVersion('v1'), type: 'file', size: STREAM_MIN_SIZE })
    const result = await call(ctx, 'read', { file_path: 'big.txt' })
    expect(result.isError).toBe(false)
    expect(text(result)).toContain('1: alpha')
    expect(streamSpy).toHaveBeenCalled()
    expect(readSpy).not.toHaveBeenCalled()
  })

  it('streams when the backend reports no size (never buffers a size-less file)', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:a.txt', 'alpha')
    const streamSpy = vi.spyOn(fs, 'streamText')
    fs.stat = async () => ({ version: FsVersion('v1'), type: 'file' }) // no size
    const result = await call(ctx, 'read', { file_path: 'a.txt' })
    expect(result.isError).toBe(false)
    expect(streamSpy).toHaveBeenCalled()
  })

  it('surfaces a byte-capped read as a truncated footer', async () => {
    const { ctx, fs } = await setup()
    // Many long lines so the window hits the byte cap before EOF.
    fs.files.set('key:big.txt', Array.from({ length: 2000 }, () => 'y'.repeat(100)).join('\n'))
    const result = await call(ctx, 'read', { file_path: 'big.txt' })
    expect(result.isError).toBe(false)
    expect(text(result)).toContain('Output capped.')
  })

  it('attaches the structured window as presentation meta, and presentResult narrows it into a read card', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:a.ts', 'const x = 1\nconst y = 2')
    const result = await call(ctx, 'read', { file_path: 'a.ts' })
    expect(result.isError).toBe(false)
    if (result.isError) throw new Error('expected read success')
    // The extension drives the lang hint; the window rides on persisted meta.
    expect(result.meta).toEqual({
      path: '/abs/a.ts',
      offset: 1,
      lines: [{ number: 1, text: 'const x = 1' }, { number: 2, text: 'const y = 2' }],
      totalLines: 2,
      lang: 'ts',
    })
    const view = ctx.tools.get('read')?.presentResult?.({ file_path: 'a.ts' }, result)
    expect(view).toEqual({
      card: 'read',
      path: '/abs/a.ts',
      offset: 1,
      lines: [{ number: 1, text: 'const x = 1' }, { number: 2, text: 'const y = 2' }],
      totalLines: 2,
      lang: 'ts',
      content: [{ type: 'text', text: '1: const x = 1\n2: const y = 2\n\n(End of file - total 2 lines)' }],
    })
  })

  it('omits the lang hint in meta for an extension that maps to no language', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:notes', 'plain')
    const result = await call(ctx, 'read', { file_path: 'notes' })
    if (result.isError) throw new Error('expected read success')
    expect(result.meta).toEqual({ path: '/abs/notes', offset: 1, lines: [{ number: 1, text: 'plain' }], totalLines: 1 })
  })
})

describe('formatReadOutput footer variants', () => {
  const base: FileReadOutcome = { offset: 1, lines: [{ number: 1, text: 'x' }], totalLines: 1 }

  it('reports a byte-capped read', () => {
    const out = formatReadOutput('/f', { ...base, totalLines: 99, truncatedByBytes: true })
    expect(out).toContain('(Output capped. Showing lines 1-1. Use offset=2 to continue.)')
  })

  it('reports a more-remaining page', () => {
    const out = formatReadOutput('/f', { ...base, totalLines: 99 })
    expect(out).toContain('(Showing lines 1-1 of 99. Use offset=2 to continue.)')
  })

  it('reports end-of-file', () => {
    expect(formatReadOutput('/f', base)).toContain('(End of file - total 1 lines)')
  })

  it('renders an empty file as just the footer', () => {
    const out = formatReadOutput('/f', { ...base, lines: [], totalLines: 0 })
    expect(out).toContain('(End of file - total 0 lines)')
    expect(out).not.toContain(': ')
  })
})

describe('write tool', () => {
  it('formats a create result and uses createIfAbsent (unobserved, with the gate)', async () => {
    const { ctx, fs } = await setup()
    const result = await call(ctx, 'write', { file_path: 'a.txt', content: 'hi' }, { session: { header: {} } })
    expect(result.isError).toBe(false)
    if (result.isError) throw new Error('expected write success')
    expect(result.value).toEqual({ path: '/abs/a.txt', operation: 'create', before: null, after: 'hi' })
    expect(text(result)).toContain('Created file')
    expect(result.meta).toEqual({
      diffs: [],
      fileDeltas: [{ path: 'a.txt', linesAdded: 1, linesRemoved: 0 }],
    })
    expect(fs.writeIntents).toEqual([{ kind: 'createIfAbsent' }])
  })

  it('rejects a blank file_path', async () => {
    const { ctx } = await setup()
    const result = await call(ctx, 'write', { file_path: '   ', content: 'hi' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('file_path must be a non-empty string')
  })

  it('propagates a backend FsError as an isError result carrying its code and remedy', async () => {
    const { ctx, fs } = await setup()
    fs.rejectWith = new FsError('blocked', 'FS_STALE_VERSION')
    const result = await call(ctx, 'write', { file_path: 'a.txt', content: 'hi' })
    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { name: 'FsError', code: 'FS_STALE_VERSION' } })
    expect(text(result)).toContain('re-read the file, then retry')
  })
})

describe('edit tool', () => {
  it('formats a single-replacement success after a read', async () => {
    const { ctx, fs } = await setup()
    const session = { header: {} }
    fs.files.set('key:a.txt', 'a')
    await call(ctx, 'read', { file_path: 'a.txt' }, { session })
    const result = await call(ctx, 'edit', { file_path: 'a.txt', old_string: 'a', new_string: 'b' }, { session })
    if (result.isError) throw new Error('expected edit success')
    expect(result.value).toEqual({ path: '/abs/a.txt', before: 'a', after: 'b' })
    expect(text(result)).toBe('The file /abs/a.txt has been updated successfully.')
  })

  it('formats the replace_all success message distinctly', async () => {
    const { ctx, fs } = await setup()
    const session = { header: {} }
    fs.files.set('key:a.txt', 'a a a')
    await call(ctx, 'read', { file_path: 'a.txt' }, { session })
    const result = await call(ctx, 'edit', { file_path: 'a.txt', old_string: 'a', new_string: 'b', replace_all: true }, { session })
    expect(text(result)).toBe('The file /abs/a.txt has been updated. All occurrences were successfully replaced.')
  })

  it('rejects identical old/new strings', async () => {
    const { ctx } = await setup()
    const result = await call(ctx, 'edit', { file_path: 'a.txt', old_string: 'x', new_string: 'x' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('must differ')
  })

  it('rejects an empty old_string', async () => {
    const { ctx } = await setup()
    const result = await call(ctx, 'edit', { file_path: 'a.txt', old_string: '', new_string: 'x' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('old_string must be a non-empty string')
  })

  it('rejects a blank file_path', async () => {
    const { ctx } = await setup()
    const result = await call(ctx, 'edit', { file_path: '  ', old_string: 'a', new_string: 'b' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('file_path must be a non-empty string')
  })

  it('propagates FS_NOT_OBSERVED when the file was never read (the gate decides)', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:a.txt', 'hello')
    const result = await call(ctx, 'edit', { file_path: 'a.txt', old_string: 'a', new_string: 'b' }, { session: { header: {} } })
    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_NOT_OBSERVED' } })
  })
})

describe('tool-owned presentation (pure presentCall)', () => {
  // presentCall is a pure display function of args (no I/O); it drives the
  // card's title/kind and the `locations` a UI follows along to.
  const presentCall = async (name: string, args: unknown) => {
    const { ctx } = await setup()
    return ctx.tools.get(name)?.presentCall?.(args)
  }

  const presentResult = async (name: string, args: unknown, result: ToolResult) => {
    const { ctx } = await setup()
    return ctx.tools.get(name)?.presentResult?.(args, result)
  }

  it('read: generic card titled by file with the read window, read kind, location with the offset line', async () => {
    expect(await presentCall('read', { file_path: 'src/a.ts', offset: 12, limit: 40 })).toEqual({
      card: 'generic', title: 'Read src/a.ts (12 - 51)', kind: 'read',
      locations: [{ path: 'src/a.ts', line: 12 }],
    })
  })

  it('read: bare title and line-1 location when offset/limit are unset', async () => {
    expect(await presentCall('read', { file_path: 'a.txt' })).toEqual({
      card: 'generic', title: 'Read a.txt', kind: 'read', locations: [{ path: 'a.txt', line: 1 }],
    })
  })

  it('read: completed presentation is a read card carrying the structured window with the envelope stripped', async () => {
    // The structured line data rides on persisted meta (the raw output object is
    // not on the wire); presentResult narrows it and appends the stripped text as
    // the no-capability `content` fallback.
    const meta = { path: '/tmp/a.ts', offset: 1, lines: [{ number: 1, text: 'hello' }], totalLines: 1, lang: 'ts' }
    expect(await presentResult('read', { file_path: 'a.ts' }, {
      content: [{ type: 'text', text: '<path>/tmp/a.ts</path>\n<type>file</type>\n<content>\n1: hello\n\n(End of file - total 1 lines)\n</content>' }],
      isError: false,
      meta,
    })).toEqual({
      card: 'read',
      path: '/tmp/a.ts',
      offset: 1,
      lines: [{ number: 1, text: 'hello' }],
      totalLines: 1,
      lang: 'ts',
      content: [{ type: 'text', text: '1: hello\n\n(End of file - total 1 lines)' }],
    })
    // A window whose extension maps to no language omits `lang` from the card.
    expect(await presentResult('read', { file_path: 'notes' }, {
      content: [{ type: 'text', text: '<path>/tmp/notes</path>\n<type>file</type>\n<content>\nbody\n</content>' }],
      isError: false,
      meta: { path: '/tmp/notes', offset: 1, lines: [{ number: 1, text: 'body' }], totalLines: 1 },
    })).toEqual({
      card: 'read',
      path: '/tmp/notes',
      offset: 1,
      lines: [{ number: 1, text: 'body' }],
      totalLines: 1,
      content: [{ type: 'text', text: 'body' }],
    })
    // Malformed envelope text with valid meta still declines (the fallback text is unavailable).
    expect(await presentResult('read', { file_path: 'a.ts' }, {
      content: [{ type: 'text', text: 'malformed replay' }],
      isError: false,
      meta,
    })).toBeUndefined()
    // Valid envelope but absent/malformed meta declines to the generic fallback.
    expect(await presentResult('read', { file_path: 'a.ts' }, {
      content: [{ type: 'text', text: '<path>/tmp/a.ts</path>\n<type>file</type>\n<content>\n1: hello\n</content>' }],
      isError: false,
    })).toBeUndefined()
    expect(await presentResult('read', { file_path: 'a.ts' }, {
      content: [{ type: 'text', text: '<path>/tmp/a.ts</path>\n<type>file</type>\n<content>\n1: hello\n</content>' }],
      isError: false,
      meta: { path: '/tmp/a.ts', lines: 'nope', totalLines: 1 },
    })).toBeUndefined()
  })

  it('read: completed presentation declines errors and non-single-text content', async () => {
    const envelope = '<path>/tmp/a.txt</path>\n<type>file</type>\n<content>\nbody\n</content>'
    const meta = { path: '/tmp/a.txt', offset: 1, lines: [{ number: 1, text: 'body' }], totalLines: 1 }
    expect(await presentResult('read', { file_path: 'a.txt' }, {
      content: [{ type: 'text', text: envelope }],
      isError: true,
      meta,
    })).toBeUndefined()
    expect(await presentResult('read', { file_path: 'a.txt' }, {
      content: [{ type: 'text', text: envelope }, { type: 'text', text: 'second' }],
      isError: false,
      meta,
    })).toBeUndefined()
    expect(await presentResult('read', { file_path: 'a.txt' }, {
      content: [{ type: 'reasoning', text: envelope }],
      isError: false,
      meta,
    })).toBeUndefined()
  })

  it('read: "from line N" window when only offset is set', async () => {
    expect(await presentCall('read', { file_path: 'a.txt', offset: 5 })).toEqual({
      card: 'generic', title: 'Read a.txt (from line 5)', kind: 'read', locations: [{ path: 'a.txt', line: 5 }],
    })
  })

  it('write: diff card (new-file style, oldText null), location', async () => {
    expect(await presentCall('write', { file_path: 'out.txt', content: 'hello' })).toEqual({
      card: 'diff', title: 'Write out.txt',
      diffs: [{ path: 'out.txt', oldText: null, newText: 'hello' }],
      locations: [{ path: 'out.txt' }],
    })
  })

  it('read: a limit with no offset windows from line 1', async () => {
    expect(await presentCall('read', { file_path: 'a.txt', limit: 10 })).toEqual({
      card: 'generic', title: 'Read a.txt (1 - 10)', kind: 'read', locations: [{ path: 'a.txt', line: 1 }],
    })
  })

  it('edit: an empty old_string maps to oldText null (a whole-file replace diff)', async () => {
    // presentCall runs on replay of raw logged args, which parseEditArgs does not
    // gate — an empty old_string must still produce a valid diff (oldText null).
    expect(await presentCall('edit', { file_path: 'a.txt', old_string: '', new_string: 'seed' })).toEqual({
      card: 'diff', title: 'Edit a.txt',
      diffs: [{ path: 'a.txt', oldText: null, newText: 'seed' }],
      locations: [{ path: 'a.txt' }],
    })
  })
})

describe('result-time contextual diff (meta + presentResult)', () => {
  // An edit records the applied contextual hunk on `tool/result` meta, and the tool's
  // presentResult narrows it back into a replayable `diff` result card.
  const withContext = 'a\nb\nc\nOLD\nd\ne\nf\n'

  it('edit: execute attaches the applied hunk and its line delta as meta', async () => {
    const { ctx, fs } = await setup()
    const session = { header: {} }
    fs.files.set('key:a.txt', withContext)
    await call(ctx, 'read', { file_path: 'a.txt' }, { session })
    const result = await call(ctx, 'edit', { file_path: 'a.txt', old_string: 'OLD', new_string: 'NEW' }, { session })
    expect(result.isError).toBe(false)
    expect(result.meta).toEqual({
      diffs: [{ path: 'a.txt', oldText: 'a\nb\nc\nOLD\nd\ne\nf', newText: 'a\nb\nc\nNEW\nd\ne\nf' }],
      fileDeltas: [{ path: 'a.txt', linesAdded: 1, linesRemoved: 1 }],
    })
  })

  it('edit: presentResult turns the meta into a diff result card', async () => {
    const { ctx, fs } = await setup()
    const session = { header: {} }
    fs.files.set('key:a.txt', withContext)
    await call(ctx, 'read', { file_path: 'a.txt' }, { session })
    const result = await call(ctx, 'edit', { file_path: 'a.txt', old_string: 'OLD', new_string: 'NEW' }, { session })
    const view = ctx.tools.get('edit')?.presentResult?.({ file_path: 'a.txt', old_string: 'OLD', new_string: 'NEW' }, result)
    expect(view).toEqual({
      card: 'diff', title: 'Edit a.txt',
      diffs: [{ path: 'a.txt', oldText: 'a\nb\nc\nOLD\nd\ne\nf', newText: 'a\nb\nc\nNEW\nd\ne\nf' }],
    })
  })

  it('write OVERWRITE: execute attaches a contextual hunk; presentResult renders a diff card', async () => {
    const { ctx, fs } = await setup()
    const session = { header: {} }
    fs.files.set('key:a.txt', withContext)
    await call(ctx, 'read', { file_path: 'a.txt' }, { session })
    const result = await call(ctx, 'write', { file_path: 'a.txt', content: 'a\nb\nc\nNEW\nd\ne\nf\n' }, { session })
    expect(result.isError).toBe(false)
    expect(result.meta).toEqual({
      diffs: [{ path: 'a.txt', oldText: 'a\nb\nc\nOLD\nd\ne\nf', newText: 'a\nb\nc\nNEW\nd\ne\nf' }],
      fileDeltas: [{ path: 'a.txt', linesAdded: 1, linesRemoved: 1 }],
    })
    const view = ctx.tools.get('write')?.presentResult?.({ file_path: 'a.txt', content: 'x' }, result)
    expect(view).toEqual({ card: 'diff', title: 'Write a.txt', diffs: [{ path: 'a.txt', oldText: 'a\nb\nc\nOLD\nd\ne\nf', newText: 'a\nb\nc\nNEW\nd\ne\nf' }] })
  })

  it('write CREATE: an empty applied-diff projection still falls back to the whole-file diff card', async () => {
    // A create has no prior content, yet the completed replacement view must
    // remain a diff instead of clobbering the pending new-file diff with text.
    const { ctx } = await setup()
    const session = { header: {} }
    const result = await call(ctx, 'write', { file_path: 'new.txt', content: 'fresh\n' }, { session })
    expect(result.isError).toBe(false)
    expect(result.meta).toEqual({ diffs: [], fileDeltas: [{ path: 'new.txt', linesAdded: 1, linesRemoved: 0 }] })
    const view = ctx.tools.get('write')?.presentResult?.({ file_path: 'new.txt', content: 'fresh\n' }, result)
    expect(view).toEqual({ card: 'diff', title: 'Write new.txt', diffs: [{ path: 'new.txt', oldText: null, newText: 'fresh\n' }] })
  })

  it('write OVERWRITE with identical content: an empty applied-diff projection falls back to a whole-file diff', async () => {
    const { ctx, fs } = await setup()
    const session = { header: {} }
    fs.files.set('key:a.txt', 'same\n')
    await call(ctx, 'read', { file_path: 'a.txt' }, { session })
    const result = await call(ctx, 'write', { file_path: 'a.txt', content: 'same\n' }, { session })
    expect(result.isError).toBe(false)
    expect(result.meta).toEqual({ diffs: [], fileDeltas: [{ path: 'a.txt', linesAdded: 0, linesRemoved: 0 }] })
    const view = ctx.tools.get('write')?.presentResult?.({ file_path: 'a.txt', content: 'same\n' }, result)
    expect(view).toEqual({ card: 'diff', title: 'Write a.txt', diffs: [{ path: 'a.txt', oldText: null, newText: 'same\n' }] })
  })

  it('presentResult returns undefined on an error result (nothing applied)', async () => {
    const { ctx } = await setup()
    const errorResult = { content: [{ type: 'text' as const, text: 'Error: boom' }], isError: true }
    expect(ctx.tools.get('edit')?.presentResult?.({ file_path: 'a.txt', old_string: 'x', new_string: 'y' }, errorResult)).toBeUndefined()
    expect(ctx.tools.get('write')?.presentResult?.({ file_path: 'a.txt', content: 'y' }, errorResult)).toBeUndefined()
  })

  it('edit presentResult returns undefined on malformed meta (defensive narrowing)', async () => {
    // edit has no whole-file fallback (only a literal replacement), so a malformed
    // meta yields the generic "updated successfully" rendering.
    const { ctx } = await setup()
    const badMeta = { content: [{ type: 'text' as const, text: 'ok' }], isError: false, meta: { diffs: 'nope' } }
    expect(ctx.tools.get('edit')?.presentResult?.({ file_path: 'a.txt', old_string: 'x', new_string: 'y' }, badMeta)).toBeUndefined()
  })

  it('write presentResult falls back to a whole-file diff on malformed meta (never leaks the result text)', async () => {
    // write always renders a diff card so the completed update can't clobber the
    // pending diff with the model-facing text; a malformed meta falls back to the
    // args-derived whole-file diff, same as a create.
    const { ctx } = await setup()
    const badMeta = { content: [{ type: 'text' as const, text: 'ok' }], isError: false, meta: { diffs: 'nope' } }
    const view = ctx.tools.get('write')?.presentResult?.({ file_path: 'a.txt', content: 'y' }, badMeta)
    expect(view).toEqual({ card: 'diff', title: 'Write a.txt', diffs: [{ path: 'a.txt', oldText: null, newText: 'y' }] })
  })
})

describe('read caps are plugin config', () => {
  async function setupWith(config: ToolFs.Config) {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(FakeFs)
    await ctx.plugin(FsPolicy)
    await ctx.plugin(ToolFs, config)
    return { ctx, fs: ctx.fs as FakeFs }
  }

  it('a configured readLimit is both the default and the cap, and the schema names it', async () => {
    const { ctx, fs } = await setupWith({ readLimit: 2 })
    fs.files.set('key:a.txt', 'one\ntwo\nthree\nfour')
    const result = await call(ctx, 'read', { file_path: 'a.txt' })
    expect(text(result)).toContain('(Showing lines 1-2 of 4. Use offset=3 to continue.)')
    const overCap = await call(ctx, 'read', { file_path: 'a.txt', limit: 3 })
    expect(overCap.isError).toBe(true)
    expect(text(overCap)).toContain('less than or equal to 2')
    const readSchema = ctx.tools.schemas().find(s => s.name === 'read')
    expect(JSON.stringify(readSchema)).toContain('Defaults to 2.')
  })

  it('a configured readMaxLineLength truncates lines at the configured length', async () => {
    const { ctx, fs } = await setupWith({ readMaxLineLength: 4 })
    fs.files.set('key:a.txt', 'abcdefgh')
    const result = await call(ctx, 'read', { file_path: 'a.txt' })
    expect(text(result)).toContain('1: abcd... (line truncated to 4 chars)')
  })

  it('a configured readMaxBytes caps the window at the configured bytes', async () => {
    const { ctx, fs } = await setupWith({ readMaxBytes: 9 })
    fs.files.set('key:a.txt', 'aaaa\nbbbb\ncccc')
    const result = await call(ctx, 'read', { file_path: 'a.txt' })
    expect(result.isError).toBe(false)
    if (result.isError) throw new Error('expected read success')
    expect(result.value).toMatchObject({ totalLines: 3 })
    expect(text(result)).toContain('Output capped.')
    expect(text(result)).not.toContain('cccc')
  })

  it('a configured readStreamMinSize routes smaller files to the streaming path', async () => {
    const { ctx, fs } = await setupWith({ readStreamMinSize: 5 })
    fs.files.set('key:a.txt', 'alpha\nbeta')
    const readSpy = vi.spyOn(fs, 'readText')
    const streamSpy = vi.spyOn(fs, 'streamText')
    const result = await call(ctx, 'read', { file_path: 'a.txt' })
    expect(result.isError).toBe(false)
    expect(streamSpy).toHaveBeenCalled()
    expect(readSpy).not.toHaveBeenCalled()
  })

  it.each([
    ['readLimit', { readLimit: 0 }],
    ['readLimit', { readLimit: 2.5 }],
    ['readMaxLineLength', { readMaxLineLength: -1 }],
    ['readMaxBytes', { readMaxBytes: Number.NaN }],
    ['readStreamMinSize', { readStreamMinSize: 0 }],
  ] as const)('rejects a non-positive or fractional %s at load', async (name, config) => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(FakeFs)
    await expect(ctx.plugin(ToolFs, config)).rejects.toThrow(new RegExp(`tool-fs: ${name} must be a positive integer`))
  })

  it('has no default export (namespace plugin export shape)', () => {
    expect('default' in ToolFs).toBe(false)
  })
})

describe('sandbox escalation API (write/edit)', () => {
  /** A confining fake `ctx.fs`: reports a default mode, records each per-call policy, and can arm a sandbox denial. */
  class SandboxingFakeFs extends FakeFs {
    stamped: (SandboxExecutionPolicy | undefined)[] = []
    override get sandboxMode(): SandboxMode {
      return 'workspace-write'
    }
    /** `ws/` paths land inside the session workspace, `rel/` paths carry a non-local display path. */
    override async resolve(path: string): Promise<FsTarget> {
      if (path.startsWith('ws/')) return { targetKey: FsTargetKey(`key:${path}`), displayPath: `/session-project/${path.slice(3)}` }
      if (path.startsWith('rel/')) return { targetKey: FsTargetKey(`key:${path}`), displayPath: path }
      return super.resolve(path)
    }
    override async writeText(
      target: FsTarget,
      content: string,
      expected?: FsWriteIntent,
      _signal?: AbortSignal,
      sandboxPolicy?: SandboxExecutionPolicy,
    ): Promise<FsWriteOutcome> {
      this.stamped.push(sandboxPolicy)
      return super.writeText(target, content, expected)
    }
    override async editText(
      target: FsTarget,
      edit: FsEditRequest,
      expected?: { version: FsVersion },
      _signal?: AbortSignal,
      sandboxPolicy?: SandboxExecutionPolicy,
    ): Promise<FsEditOutcome> {
      this.stamped.push(sandboxPolicy)
      return super.editText(target, edit, expected)
    }
  }

  async function setupConfining(opts: { approval?: boolean } = {}) {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(SessionProjectionRegistry)
    ctx.sessionProjections.register(turnBoundaryProjectionDefinition)
    await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write' })
    await ctx.plugin(SandboxingFakeFs)
    await ctx.plugin(FsPolicy)
    if (opts.approval === true) await ctx.plugin(ApprovalService)
    await ctx.plugin(ToolFs)
    return { ctx, fs: ctx.fs as SandboxingFakeFs }
  }

  it('uses the isolated physical root for both filesystem mutation and sandbox policy', async () => {
    const { ctx, fs } = await setupConfining()
    const logicalRoot = resolve('/session-project')
    const physicalRoot = resolve('/isolated/session-project')
    const agent = escalationAgent() as { id: SessionId; session: { id: SessionId; header: { cwd: string } } }
    ctx.provide('workspaceBranchViews', { get: async (id: string) => id === 'sess-fs-esc'
      ? { branchId: id, sessionId: id, logicalRoot, physicalRoot }
      : undefined } as never)
    const result = await call(ctx, 'write', { file_path: 'new.txt', content: 'isolated' }, agent)
    expect(result.isError).toBe(false)
    expect(fs.stamped[0]?.workspaceRoot).toBe(physicalRoot)
  })

  /** A fake agent whose session records appends (the approval audit trail), mid-turn, carrying the given events for the fold. */
  function escalationAgent(records: Array<{ type: string; data?: Record<string, unknown> }> = []): object {
    const id = SessionId('sess-fs-esc')
    const events: Array<{
      type: string
      seq: ReturnType<typeof SessionSeq>
      time: number
      data: Record<string, unknown>
    }> = [
      { type: 'turn/start', seq: SessionSeq(0), time: 0, data: { turn: 1 } },
      ...records.map((record, index) => ({
        type: record.type,
        seq: SessionSeq(index + 1),
        time: index + 1,
        data: record.data ?? {},
      })),
    ]
    return {
      id,
      session: {
        id,
        header: { version: 0, id, createdAt: 0, cwd: '/session-project', isSeeded: false },
        inheritedEventCount: SessionLogOffset(0),
        firstLiveSeq: SessionLogOffset(0),
        get seq() { return SessionLogOffset(events.length) },
        eventAt: (seq: ReturnType<typeof SessionSeq>) => events[seq],
        snapshotEvents: (
          fromSeq = SessionLogOffset(0),
          toSeqExclusive = SessionLogOffset(events.length),
        ) => events.slice(fromSeq, toSeqExclusive),
        append: (type: string, data: Record<string, unknown>) => {
          const event = {
            type,
            seq: SessionSeq(events.length),
            time: events.length,
            data,
          }
          events.push(event)
          return event
        },
      },
    }
  }

  function fsSchema(ctx: Context, name: 'write' | 'edit') {
    const schema = ctx.tools.schemas().find(s => s.name === name)
    if (!schema) throw new Error(`${name} tool not registered`)
    return schema as unknown as { parameters: { properties: Record<string, { enum?: string[] }> } }
  }

  it('fails load when a confining filesystem has no shared sandbox-policy resolver', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(SandboxingFakeFs)
    await expect(ctx.plugin(ToolFs)).rejects.toThrow('tool-fs: the mounted filesystem confines but ctx.sandboxPolicy is missing')
  })

  it('advertises no escalation fields under a non-confining backend', async () => {
    const { ctx } = await setup()
    expect(ctx.fs.sandboxMode).toBeUndefined()
    for (const name of ['write', 'edit'] as const) {
      const props = fsSchema(ctx, name).parameters.properties
      expect(props['sandbox_permissions']).toBeUndefined()
      expect(props['justification']).toBeUndefined()
    }
  })

  it('advertises the closed target vocabulary on write and edit under a confining backend', async () => {
    const { ctx } = await setupConfining()
    for (const name of ['write', 'edit'] as const) {
      const props = fsSchema(ctx, name).parameters.properties
      expect(props['sandbox_permissions']?.enum).toEqual(['workspace-write', 'danger-full-access'])
      expect(props['justification']).toBeDefined()
    }
  })

  it('a plain write stamps the default mode with the calling session root', async () => {
    const { ctx, fs } = await setupConfining()
    await call(ctx, 'write', { file_path: 'a.txt', content: 'x' }, escalationAgent())
    expect(fs.stamped).toEqual([{
      mode: 'workspace-write',
      workspaceRoot: resolve('/session-project'),
      sessionId: SessionId('sess-fs-esc'),
    }])
  })

  it('a standing session override folds onto the stamp', async () => {
    const { ctx, fs } = await setupConfining()
    await call(ctx, 'write', { file_path: 'a.txt', content: 'x' }, escalationAgent([{ type: 'sandbox/mode', data: { mode: 'read-only' } }]))
    expect(fs.stamped).toEqual([{
      mode: 'read-only',
      workspaceRoot: resolve('/session-project'),
      sessionId: SessionId('sess-fs-esc'),
    }])
  })

  it('a denied write maps to the shared marker plus the escalation hint (isError)', async () => {
    const { ctx, fs } = await setupConfining()
    fs.rejectWith = new FsError('denied', 'FS_SANDBOX_DENIED')
    const result = await call(ctx, 'write', { file_path: 'a.txt', content: 'x' }, escalationAgent())
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('[sandbox: file access denied under workspace-write mode]')
    expect(text(result)).toContain('retry this exact operation once with sandbox_permissions')
  })

  it('a non-FS_SANDBOX_DENIED provider error passes through unchanged', async () => {
    const { ctx, fs } = await setupConfining()
    fs.rejectWith = new FsError('boom', 'FS_IO_ERROR')
    const result = await call(ctx, 'write', { file_path: 'a.txt', content: 'x' }, escalationAgent())
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('boom')
    expect(text(result)).not.toContain('[sandbox:')
  })

  it('an approved escalation stamps the granted mode onto that write', async () => {
    const { ctx, fs } = await setupConfining({ approval: true })
    ctx.on('approval/request', () => Promise.resolve('allowed-once' as const))
    // Pass a signal so the escalation ask forwards it to the approval request
    // (the request rides the tool-execution abort signal).
    await ctx.tools.execute({
      callId: ToolCallId('call-fs-esc-grant'),
      name: 'write',
      arguments: { file_path: 'a.txt', content: 'x', sandbox_permissions: 'danger-full-access', justification: 'the test needs it' },
      agent: escalationAgent() as never,
      signal: new AbortController().signal,
    })
    expect(fs.stamped).toEqual([{
      mode: 'danger-full-access',
      workspaceRoot: resolve('/session-project'),
      sessionId: SessionId('sess-fs-esc'),
    }])
  })

  it('a rejected escalation fails closed with its own text and never mutates', async () => {
    const { ctx, fs } = await setupConfining({ approval: true })
    ctx.on('approval/request', () => Promise.resolve('rejected' as const))
    const result = await call(ctx, 'edit', { file_path: 'a.txt', old_string: 'x', new_string: 'y', sandbox_permissions: 'danger-full-access', justification: 'the test needs it' }, escalationAgent())
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('the user rejected escalating this operation to "danger-full-access"')
    expect(fs.stamped).toEqual([])
  })

  it('escalation without an approval service fails closed', async () => {
    const { ctx } = await setupConfining()
    const result = await call(ctx, 'write', { file_path: 'a.txt', content: 'x', sandbox_permissions: 'danger-full-access', justification: 'why' }, escalationAgent())
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('no approval service is composed')
  })

  it('escalation with an approval service but no agent fails closed', async () => {
    const { ctx } = await setupConfining({ approval: true })
    const result = await call(ctx, 'write', { file_path: 'a.txt', content: 'x', sandbox_permissions: 'danger-full-access', justification: 'why' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('no agent to route it through')
  })

  it('a read inside the session workspace, or on a backend without local paths, never asks', async () => {
    const { ctx, fs } = await setupConfining({ approval: true })
    const asked: string[] = []
    ctx.on('approval/request', (request) => { asked.push(String(request.reason)); return Promise.resolve('rejected' as const) })
    fs.files.set('key:ws/in.txt', 'inside')
    fs.files.set('key:rel/remote.txt', 'remote')
    expect((await call(ctx, 'read', { file_path: 'ws/in.txt' }, escalationAgent())).isError).toBe(false)
    expect((await call(ctx, 'read', { file_path: 'rel/remote.txt' }, escalationAgent())).isError).toBe(false)
    expect(asked).toEqual([])
  })

  it('a read outside the workspace asks the user once, then reads that directory freely', async () => {
    const { ctx, fs } = await setupConfining({ approval: true })
    const asked: string[] = []
    ctx.on('approval/request', (request) => { asked.push(String(request.reason)); return Promise.resolve('allowed-once' as const) })
    fs.files.set('key:a.txt', 'alpha')
    fs.files.set('key:b.txt', 'beta')
    const agent = escalationAgent()
    expect(text(await call(ctx, 'read', { file_path: 'a.txt' }, agent))).toContain('alpha')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('read files outside the workspace in')
    expect(text(await call(ctx, 'read', { file_path: 'b.txt' }, agent))).toContain('beta')
    expect(asked).toHaveLength(1)
  })

  it('a rejected outside read fails closed and never touches the file', async () => {
    const { ctx, fs } = await setupConfining({ approval: true })
    ctx.on('approval/request', () => Promise.resolve('rejected' as const))
    fs.files.set('key:a.txt', 'alpha')
    const readSpy = vi.spyOn(fs, 'readText')
    const result = await call(ctx, 'read', { file_path: 'a.txt' }, escalationAgent())
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('the user rejected escalating this read')
    expect(readSpy).not.toHaveBeenCalled()
  })

  it('an outside read with no agent to route the approval through fails closed', async () => {
    const { ctx } = await setupConfining({ approval: true })
    const result = await call(ctx, 'read', { file_path: 'a.txt' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('no agent to route it through')
  })

  it('rejects the escalation argument pairing (one field without the other)', async () => {
    const { ctx } = await setupConfining()
    const missing = await call(ctx, 'write', { file_path: 'a.txt', content: 'x', sandbox_permissions: 'workspace-write' }, escalationAgent())
    expect(missing.isError).toBe(true)
    expect(text(missing)).toContain('sandbox_permissions requires a justification')
  })

  it('sandbox_permissions under a non-confining backend fails closed (unadvertised field still reaches execute)', async () => {
    const { ctx } = await setup()
    const result = await call(ctx, 'write', { file_path: 'a.txt', content: 'x', sandbox_permissions: 'workspace-write', justification: 'why' }, escalationAgent())
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('not available in this composition')
  })
})

/** Create a real per-agent scope over the mounted tool plugins. */
async function guidanceScope(ctx: Context) {
  const key = {}
  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, key) },
    { inject: ['tools', 'systemPrompt'] }))
  return { key, scope }
}

const originalGuidance = {
  read: 'Use the read tool — not shell commands like cat — to inspect text files. Results include line numbers. Use offset and limit to continue reading large files, or symbol to read one function, class, or method by name. Reading the same lines again while the file is unchanged returns a short note instead of the text, because the earlier result is still in the conversation.',
  write: 'Use the write tool to create files or completely replace file contents. Existing files are overwritten, so read an existing file first (the default fs-observation-policy requires it) and prefer edit for targeted changes.',
  edit: 'Use the edit tool for targeted changes to existing UTF-8 text files. It replaces literal old_string with new_string; by default old_string must appear exactly once. If old_string appears multiple times, provide a more specific old_string or set replace_all to true. Read the file first (the default fs-observation-policy requires it), unless you just created or edited it in this session.',
  replace_lines: 'Use the replace_lines tool to replace or delete whole lines of an existing UTF-8 text file when you already know their 1-based line numbers, both ends inclusive, as read shows them. An empty new_text deletes the lines. Pass expected_text with the current lines so a wrong range fails instead of overwriting other code. Line numbers move after every change, so read again before the next call. Read the file first (the default fs-observation-policy requires it), unless you just created or edited it in this session. Prefer edit when the change is easier to locate by its text.',
  delete: 'Use the delete tool to remove one whole file instead of a shell command such as rm. It never deletes directories or symbolic links. Read the file first (the default fs-observation-policy requires it), unless you just created or edited it in this session.',
}

/** Guidance of the path tools, shown whenever move_file is visible. */
const pathOpsGuidance = 'Use move_file to rename or move a file or a whole directory, copy_file to duplicate one, make_dir to create a directory, and file_info to check whether a path exists and what it is before acting on it; prefer them over shell commands such as mv, cp, mkdir, or ls, because they keep the change journal and undo accurate. They never follow symbolic links, never replace a directory, and move_file / copy_file refuse a destination that already exists unless overwrite is true for a file.'

/** The oracle text of one tool's guidance when the listed tools are visible. */
function guidanceFor(name: keyof typeof originalGuidance, visible: readonly string[]): string {
  if (name === 'write' && !visible.includes('edit')) return originalGuidance.write.replace(' and prefer edit for targeted changes', '')
  if (name === 'replace_lines' && !visible.includes('edit')) return originalGuidance.replace_lines.replace(' Prefer edit when the change is easier to locate by its text.', '')
  return originalGuidance[name]
}

describe('scope-aware filesystem guidance', () => {
  it.each(Array.from({ length: 32 }, (_, mask) => mask))('preserves exact text for visible tools (mask %i)', async (mask) => {
    const { ctx } = await setup()
    const { key, scope } = await guidanceScope(ctx)
    const names = ['read', 'write', 'edit', 'replace_lines', 'delete'] as const
    const allow = names.filter((_, index) => (mask & (1 << index)) !== 0)
    const baseline = withPersona(...names.map(name => originalGuidance[name]), pathOpsGuidance)
    expect(renderPrompt(await ctx.systemPrompt.assemble())).toBe(baseline)
    const release = scope.ctx.tools.restrict({ allow })
    try {
      const assembly = await ctx.systemPrompt.assemble({ scope: key })
      expect(assembly.tools.map(tool => tool.name)).toEqual([...allow].sort())
      const expected = withPersona(...names.filter(name => allow.includes(name)).map(name => guidanceFor(name, allow)))
      expect(renderPrompt(assembly)).toBe(expected)
      expect(renderPrompt(await ctx.systemPrompt.assemble())).toBe(baseline)
      release()
      expect(renderPrompt(await ctx.systemPrompt.assemble({ scope: key }))).toBe(baseline)
    } finally {
      await scope.dispose()
    }
  })

  it('honors deny filters and the existing exemption for own-scope tools', async () => {
    const { ctx } = await setup()
    const { key, scope } = await guidanceScope(ctx)
    const write = ctx.tools.get('write')!
    scope.ctx.tools.restrict({ deny: ['write', 'edit'] })
    try {
      expect(renderPrompt(await ctx.systemPrompt.assemble({ scope: key }))).toBe(withPersona(originalGuidance.read,
        guidanceFor('replace_lines', ['read', 'replace_lines', 'delete']), originalGuidance.delete, pathOpsGuidance))
      const denied = await call(ctx, 'write', { file_path: '/blocked', content: 'blocked' }, key)
      expect(denied.isError).toBe(true)
      expect(text(denied)).toContain('unknown tool "write"')
      scope.ctx.tools.register(write)
      const assembly = await ctx.systemPrompt.assemble({ scope: key })
      expect(assembly.tools.map(tool => tool.name)).toEqual(['copy_file', 'delete', 'file_info', 'make_dir', 'move_file', 'read', 'replace_lines', 'write'])
      expect(renderPrompt(assembly)).toBe(withPersona(originalGuidance.read,
        originalGuidance.write.replace(' and prefer edit for targeted changes', ''),
        guidanceFor('replace_lines', ['read', 'write', 'replace_lines', 'delete']), originalGuidance.delete, pathOpsGuidance))
    } finally {
      await scope.dispose()
    }
  })
})

/** Preserve the default persona and exact section separators in the oracle. */
function withPersona(...sections: string[]): string {
  return ['You are an AI agent powered by TraceAgent.', ...sections].join('\n\n')
}

/** Schema assembly only: these cases never execute user code. */
class GuidanceCodeRuntime extends CodeRuntime {
  readonly language = 'typescript'
  readonly isolation = 'fake'
  run() { return Promise.resolve({ logs: [] }) }
}

describe('scope-aware PTC guidance', () => {
  it.each(['ptc', 'both'] as const)('uses capability visibility in %s mode', async (mode) => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(GuidanceCodeRuntime)
    await ctx.plugin(ToolRuntime, { mode })
    await ctx.plugin(FakeFs)
    await ctx.plugin(ToolFs)
    const { key, scope } = await guidanceScope(ctx)
    try {
      const baseline = renderPrompt(await ctx.systemPrompt.assemble({ scope: key }))
      const release = scope.ctx.tools.restrict({ allow: ['read'] })
      const assembly = await ctx.systemPrompt.assemble({ scope: key })
      expect(assembly.tools.map(tool => tool.name)).toEqual(mode === 'ptc' ? ['run_code'] : ['read', 'run_code'])
      expect(assembly.sections.filter(section => ['tool:read', 'tool:write', 'tool:edit', 'tool:replace_lines', 'tool:delete'].includes(section.name))
        .map(section => section.text).filter(Boolean)).toEqual([originalGuidance.read])
      expect(renderPrompt(assembly)).toContain(originalGuidance.read)
      expect(renderPrompt(assembly)).not.toContain(originalGuidance.write)
      expect(renderPrompt(assembly)).not.toContain(originalGuidance.edit)
      release()
      expect(renderPrompt(await ctx.systemPrompt.assemble({ scope: key }))).toBe(baseline)
    } finally {
      await scope.dispose()
    }
  })
})

describe('read cache', () => {
  const session = (id: string) => ({ id, header: {} })

  async function readAs(ctx: Context, callId: string, args: unknown, agent: object, parent?: symbol) {
    return ctx.tools.execute({
      signal: testToolSignal,
      callId: ToolCallId(callId),
      name: 'read',
      arguments: args,
      agent: agent as never,
      ...parent === undefined ? {} : { parent: parent as never },
    })
  }

  /** Log a tool result as the session would, carrying the given blocks. */
  function logResult(ctx: Context, owner: { id: string }, callId: string, content: unknown[], extra: object = {}): void {
    ctx.emit('session/event', owner as never, {
      type: 'tool/result',
      surfaceOp: 'append',
      data: { message: { content: [{ type: 'tool-result', toolCallId: callId, content, ...extra }] } },
    } as never)
  }

  async function readAndLog(ctx: Context, owner: { id: string }, callId: string, args: unknown) {
    const result = await readAs(ctx, callId, args, { session: owner })
    logResult(ctx, owner, callId, result.content)
    return result
  }

  it('answers a repeated read of an unchanged window with a short note, and fresh: true re-reads it', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:a.txt', 'one\ntwo\nthree')
    const owner = session('s1')
    await readAndLog(ctx, owner, 'r1', { file_path: 'a.txt' })
    const again = await readAs(ctx, 'r2', { file_path: 'a.txt' }, { session: owner })
    expect(text(again)).toBe('<path>/abs/a.txt</path>\n<type>file</type>\n<unchanged>\nLines 1-3 of 3 have not changed since you read them earlier in this conversation; that result is still current. Pass fresh: true to see them again.\n</unchanged>')
    expect(ctx.tools.get('read')?.presentResult?.({ file_path: 'a.txt' }, again)).toBeUndefined()
    const fresh = await readAs(ctx, 'r3', { file_path: 'a.txt', fresh: true }, { session: owner })
    expect(text(fresh)).toContain('1: one')
    // A different window, another session, and a changed file all read the text again.
    await readAndLog(ctx, owner, 'r4', { file_path: 'a.txt', offset: 2 })
    expect(text(await readAs(ctx, 'r4b', { file_path: 'a.txt', offset: 2 }, { session: owner }))).toContain('Lines 2-3 of 3')
    expect(text(await readAs(ctx, 'r5', { file_path: 'a.txt' }, { session: session('s2') }))).toContain('1: one')
    fs.versions.set('key:a.txt', FsVersion('v9'))
    expect(text(await readAs(ctx, 'r6', { file_path: 'a.txt' }, { session: owner }))).toContain('1: one')
  })

  it('names the whole file for an empty one', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:empty.txt', '')
    const owner = session('s1')
    await readAndLog(ctx, owner, 'e1', { file_path: 'empty.txt' })
    expect(text(await readAs(ctx, 'e2', { file_path: 'empty.txt' }, { session: owner }))).toContain('This file (0 lines) have not changed')
  })

  it('remembers only results logged unchanged and without error', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:a.txt', 'one')
    const owner = session('s1')
    // Not logged at all.
    await readAs(ctx, 'n1', { file_path: 'a.txt' }, { session: owner })
    expect(text(await readAs(ctx, 'n2', { file_path: 'a.txt' }, { session: owner }))).toContain('1: one')
    // Logged with different text (another plugin spilled or rewrote it).
    logResult(ctx, owner, 'n2', [{ type: 'text', text: 'spilled' }])
    expect(text(await readAs(ctx, 'n3', { file_path: 'a.txt' }, { session: owner }))).toContain('1: one')
    // Logged as an error.
    logResult(ctx, owner, 'n3', [{ type: 'text', text: 'x' }], { isError: true })
    expect(text(await readAs(ctx, 'n4', { file_path: 'a.txt' }, { session: owner }))).toContain('1: one')
    // Logged with more than one block.
    logResult(ctx, owner, 'n4', [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])
    expect(text(await readAs(ctx, 'n5', { file_path: 'a.txt' }, { session: owner }))).toContain('1: one')
    // Results for other calls, other sessions, and other event types are ignored.
    logResult(ctx, owner, 'unknown', [{ type: 'text', text: 'x' }])
    logResult(ctx, session('s9'), 'n5', [{ type: 'text', text: 'x' }])
    ctx.emit('session/event', owner as never, { type: 'turn/start', surfaceOp: 'append', data: {} } as never)
    ctx.emit('session/event', owner as never, { type: 'turn/start', data: {} } as never)
    expect(text(await readAs(ctx, 'n6', { file_path: 'a.txt' }, { session: owner }))).toContain('1: one')
  })

  it('forgets a session when its surface is replaced or it is disposed', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:a.txt', 'one')
    const owner = session('s1')
    await readAndLog(ctx, owner, 'f1', { file_path: 'a.txt' })
    ctx.emit('session/event', owner as never, { type: 'compaction/summary', surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 }, data: {} } as never)
    expect(text(await readAs(ctx, 'f2', { file_path: 'a.txt' }, { session: owner }))).toContain('1: one')
    logResult(ctx, owner, 'f2', (await readAs(ctx, 'f2b', { file_path: 'a.txt', fresh: true }, { session: owner })).content)
    ctx.emit('session/disposed', owner as never)
    expect(text(await readAs(ctx, 'f3', { file_path: 'a.txt' }, { session: owner }))).toContain('1: one')
  })

  it('neither answers nor feeds the cache from a program sub-call or an agentless call', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:a.txt', 'one')
    const owner = session('s1')
    const sub = await readAs(ctx, 'p1', { file_path: 'a.txt' }, { session: owner }, Symbol('parent'))
    logResult(ctx, owner, 'p1', sub.content)
    expect(text(await readAs(ctx, 'p2', { file_path: 'a.txt' }, { session: owner }))).toContain('1: one')
    await readAndLog(ctx, owner, 'p3', { file_path: 'a.txt' })
    expect(text(await readAs(ctx, 'p4', { file_path: 'a.txt' }, { session: owner }, Symbol('parent')))).toContain('1: one')
    expect(text(await call(ctx, 'read', { file_path: 'a.txt' }))).toContain('1: one')
  })

  it('can be turned off, which drops fresh and the prompt sentence', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(FakeFs)
    await ctx.plugin(FsPolicy)
    await ctx.plugin(ToolFs, { readCache: false })
    const fs = ctx.fs as FakeFs
    fs.files.set('key:a.txt', 'one')
    const owner = session('s1')
    await readAndLog(ctx, owner, 'o1', { file_path: 'a.txt' })
    expect(text(await readAs(ctx, 'o2', { file_path: 'a.txt' }, { session: owner }))).toContain('1: one')
    expect(ctx.tools.schemas().find(s => s.name === 'read')?.parameters).not.toHaveProperty('properties.fresh')
    expect(renderPrompt(await ctx.systemPrompt.assemble())).not.toContain('short note instead of the text')
  })
})

describe('read by symbol', () => {
  const position = (line: number, character = 0) => ({ line, character })
  const symbol = (name: string, start: number, end: number, children: unknown[] = [], endCharacter = 1) => ({
    name,
    kind: 'function',
    range: { start: position(start), end: position(end, endCharacter) },
    selectionRange: { start: position(start), end: position(start, 3) },
    children,
  })
  const source = Array.from({ length: 12 }, (_, index) => `line ${String(index + 1)}`).join('\n')
  const agent = { session: { id: 's1', header: { cwd: process.cwd() } } }

  async function withLsp(outline: unknown[] | Error) {
    const { ctx, fs } = await setup()
    fs.files.set('key:a.ts', source)
    await ctx.plugin(Lsp)
    ctx.lsp.registerProvider({
      id: LspProviderId('fake-ts'),
      extensionToLanguage: { '.ts': 'typescript' },
      query: async () => {
        if (outline instanceof Error) throw outline
        return { kind: 'symbols', symbols: outline as never }
      },
    })
    return ctx
  }

  it('reads just the declaration, nested names, and notes other matches', async () => {
    const ctx = await withLsp([
      symbol('Parser', 1, 8, [symbol('parse', 2, 4), symbol('reset', 5, 6, [], 0)]),
      symbol('parse', 9, 10),
    ])
    const parse = text(await call(ctx, 'read', { file_path: 'a.ts', symbol: 'Parser.parse' }, agent))
    expect(parse).toContain('3: line 3')
    expect(parse).toContain('5: line 5')
    expect(parse).not.toContain('6: line 6')
    // A range ending at the start of a line leaves that line out.
    const reset = text(await call(ctx, 'read', { file_path: 'a.ts', symbol: 'Parser.reset' }, agent))
    expect(reset).toContain('6: line 6')
    expect(reset).not.toContain('7: line 7')
    const any = text(await call(ctx, 'read', { file_path: 'a.ts', symbol: 'parse' }, agent))
    expect(any).toContain('(Other declarations named parse start at line 10.)')
    expect(any).toMatch(/\n<\/content>$/u)
  })

  it('lists several other matches', async () => {
    const ctx = await withLsp([symbol('x', 0, 0), symbol('x', 2, 2), symbol('x', 4, 4)])
    expect(text(await call(ctx, 'read', { file_path: 'a.ts', symbol: 'x' }, agent)))
      .toContain('(Other declarations named x start at lines 3, 5.)')
  })

  it('names what it could not do', async () => {
    const { ctx, fs } = await setup()
    fs.files.set('key:a.ts', source)
    expect(text(await call(ctx, 'read', { file_path: 'a.ts', symbol: 'x' }, agent))).toContain('none is mounted')

    const noCwd = await withLsp([])
    expect(text(await call(noCwd, 'read', { file_path: 'a.ts', symbol: 'x' }, { session: { id: 's', header: {} } })))
      .toContain('needs a session workspace')
    expect(text(await call(noCwd, 'read', { file_path: 'a.ts', symbol: 'x' }, agent))).toContain('which has no symbols')

    const failing = await withLsp(new Error('server crashed'))
    expect(text(await call(failing, 'read', { file_path: 'a.ts', symbol: 'x' }, agent))).toContain('could not outline /abs/a.ts to find "x" (server crashed)')
    const odd = await withLsp([])
    odd.lsp.registerProvider({
      id: LspProviderId('odd'),
      extensionToLanguage: { '.odd': 'odd', '.str': 'str' },
      query: async (request) => {
        if (request.filePath.endsWith('.str')) throw 'plain string failure' as unknown as Error
        return { kind: 'hover', hover: undefined } as never
      },
    })
    ;(odd.fs as FakeFs).files.set('key:a.odd', source)
    ;(odd.fs as FakeFs).files.set('key:a.str', source)
    expect(text(await call(odd, 'read', { file_path: 'a.odd', symbol: 'x' }, agent))).toContain('which has no symbols')
    expect(text(await call(odd, 'read', { file_path: 'a.str', symbol: 'x' }, agent))).toContain('(plain string failure)')
    const many = await withLsp(Array.from({ length: 32 }, (_, index) => symbol(`s${String(index)}`, 0, 0)))
    const listed = text(await call(many, 'read', { file_path: 'a.ts', symbol: 'missing' }, agent))
    expect(listed).toContain('its top-level symbols are s0, s1')
    expect(listed).toContain('s29, and 2 more')
    const few = await withLsp([symbol('only', 0, 0)])
    expect(text(await call(few, 'read', { file_path: 'a.ts', symbol: 'missing' }, agent))).toMatch(/symbols are only$/u)
  })

  it('rejects a malformed symbol and one passed with a window', async () => {
    const ctx = await withLsp([])
    for (const bad of ['  ', 'A..b', '.a']) {
      expect(text(await call(ctx, 'read', { file_path: 'a.ts', symbol: bad }, agent))).toContain('symbol must be a declaration name')
    }
    expect(text(await call(ctx, 'read', { file_path: 'a.ts', symbol: 'x', offset: 2 }, agent))).toContain('pass symbol or offset/limit, not both')
    expect(text(await call(ctx, 'read', { file_path: 'a.ts', symbol: 'x', limit: 2 }, agent))).toContain('pass symbol or offset/limit, not both')
  })
})

describe('file text shared with subagents', () => {
  async function setupShared(sharedBytes?: number) {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(FakeFs)
    await ctx.plugin(FsPolicy)
    await ctx.plugin(ToolFs, sharedBytes === undefined ? { readCache: false } : { readCache: false, readSharedCacheBytes: sharedBytes })
    return { ctx, fs: ctx.fs as FakeFs }
  }
  const agent = (id: string, parentSession?: string) => ({
    session: { id, header: parentSession === undefined ? {} : { parentSession } },
  })

  it('lets a subagent and its own subagent take a file the parent read, at the same version', async () => {
    const { ctx, fs } = await setupShared()
    fs.files.set('key:a.txt', 'one\ntwo')
    const readSpy = vi.spyOn(fs, 'readText')
    expect(text(await call(ctx, 'read', { file_path: 'a.txt' }, agent('root')))).toContain('1: one')
    expect(text(await call(ctx, 'read', { file_path: 'a.txt' }, agent('child', 'root')))).toContain('1: one')
    expect(text(await call(ctx, 'read', { file_path: 'a.txt', offset: 2 }, agent('grandchild', 'child')))).toContain('2: two')
    expect(readSpy).toHaveBeenCalledTimes(1)
    // A changed version reads the backend again and replaces the stored text.
    fs.files.set('key:a.txt', 'uno\ndos')
    fs.versions.set('key:a.txt', FsVersion('v2'))
    expect(text(await call(ctx, 'read', { file_path: 'a.txt' }, agent('child', 'root')))).toContain('1: uno')
    expect(text(await call(ctx, 'read', { file_path: 'a.txt' }, agent('root')))).toContain('1: uno')
    expect(readSpy).toHaveBeenCalledTimes(2)
  })

  it('keeps separate session trees, calls without a session, and streamed files apart', async () => {
    const { ctx, fs } = await setupShared()
    fs.files.set('key:a.txt', 'one')
    const readSpy = vi.spyOn(fs, 'readText')
    await call(ctx, 'read', { file_path: 'a.txt' }, agent('root'))
    await call(ctx, 'read', { file_path: 'a.txt' }, agent('other'))
    await call(ctx, 'read', { file_path: 'a.txt' })
    await call(ctx, 'read', { file_path: 'a.txt' })
    expect(readSpy).toHaveBeenCalledTimes(4)
    const streamSpy = vi.spyOn(fs, 'streamText')
    fs.stat = async () => ({ version: FsVersion('v1'), type: 'file', size: STREAM_MIN_SIZE })
    await call(ctx, 'read', { file_path: 'a.txt' }, agent('root'))
    await call(ctx, 'read', { file_path: 'a.txt' }, agent('child', 'root'))
    expect(streamSpy).toHaveBeenCalledTimes(2)
  })

  it('skips a file over a quarter of the budget and evicts the least recently used', async () => {
    const { ctx, fs } = await setupShared(40)
    fs.files.set('key:big.txt', 'x'.repeat(6))
    fs.files.set('key:a.txt', 'aaaaa')
    fs.files.set('key:b.txt', 'bbbbb')
    fs.files.set('key:c.txt', 'ccccc')
    fs.files.set('key:d.txt', 'ddddd')
    fs.files.set('key:e.txt', 'eeeee')
    const readSpy = vi.spyOn(fs, 'readText')
    const reads = (): string[] => readSpy.mock.calls.map(([target]) => String(target.targetKey))
    await call(ctx, 'read', { file_path: 'big.txt' }, agent('root'))
    await call(ctx, 'read', { file_path: 'big.txt' }, agent('root'))
    expect(reads()).toEqual(['key:big.txt', 'key:big.txt'])
    for (const name of ['a', 'b', 'c', 'd', 'a', 'e', 'a', 'b']) await call(ctx, 'read', { file_path: `${name}.txt` }, agent('root'))
    // Four 10-byte texts fit; e evicts b (a was used again), so b is read twice.
    expect(reads().slice(2)).toEqual(['key:a.txt', 'key:b.txt', 'key:c.txt', 'key:d.txt', 'key:e.txt', 'key:b.txt'])
  })

  it('forgets a tree when its root session is disposed, and only then', async () => {
    const { ctx, fs } = await setupShared()
    fs.files.set('key:a.txt', 'one')
    const readSpy = vi.spyOn(fs, 'readText')
    await call(ctx, 'read', { file_path: 'a.txt' }, agent('root'))
    await call(ctx, 'read', { file_path: 'a.txt' }, agent('child', 'root'))
    ctx.emit('session/disposed', { id: 'child' } as never)
    await call(ctx, 'read', { file_path: 'a.txt' }, agent('root'))
    expect(readSpy).toHaveBeenCalledTimes(1)
    ctx.emit('session/disposed', { id: 'root' } as never)
    ctx.emit('session/disposed', { id: 'unknown' } as never)
    await call(ctx, 'read', { file_path: 'a.txt' }, agent('root'))
    expect(readSpy).toHaveBeenCalledTimes(2)
  })

  it('turns sharing off with a zero budget and rejects a bad one', async () => {
    const { ctx, fs } = await setupShared(0)
    fs.files.set('key:a.txt', 'one')
    const readSpy = vi.spyOn(fs, 'readText')
    await call(ctx, 'read', { file_path: 'a.txt' }, agent('root'))
    await call(ctx, 'read', { file_path: 'a.txt' }, agent('child', 'root'))
    expect(readSpy).toHaveBeenCalledTimes(2)
    await expect(setupShared(-1)).rejects.toThrow('readSharedCacheBytes must be a non-negative integer')
    await expect(setupShared(2.5)).rejects.toThrow('readSharedCacheBytes must be a non-negative integer')
  })

  it('keeps the budget when two reads store the same file, and drops only the disposed tree', () => {
    const ctx = new Context()
    const store = new SharedReadText(ctx, 400)
    const key = FsTargetKey('key:a.txt')
    // A child whose parent never read anything still joins the parent's tree.
    expect(store.treeOf('child', 'root')).toBe('root')
    expect(store.treeOf('child', undefined)).toBe('root')
    expect(store.treeOf('other', undefined)).toBe('other')
    store.set('root', key, FsVersion('v1'), 'a'.repeat(50))
    store.set('root', key, FsVersion('v2'), 'b'.repeat(50))
    store.set('other', key, FsVersion('v1'), 'c'.repeat(50))
    store.set('root', FsTargetKey('key:b.txt'), FsVersion('v1'), 'd'.repeat(50))
    expect(store.get('root', key, FsVersion('v2'))).toBe('b'.repeat(50))
    ctx.emit('session/disposed', { id: 'root' } as never)
    expect(store.get('root', key, FsVersion('v2'))).toBeUndefined()
    expect(store.get('other', key, FsVersion('v1'))).toBe('c'.repeat(50))
    store.set('other', FsTargetKey('key:huge.txt'), FsVersion('v1'), 'e'.repeat(51))
    expect(store.get('other', FsTargetKey('key:huge.txt'), FsVersion('v1'))).toBeUndefined()
    // The disposed tree's child starts a tree of its own next time.
    expect(store.treeOf('child', undefined)).toBe('child')
  })
})
